import ListenBrainz, { LbSimilar, LbTrack } from './listenbrainz';
import musicRepository from './music.repository';
import { ITrack } from '@/app/interfaces/track.interface';

// Suggestions from your ListenBrainz listening. See docs/discovery.md.

export interface DiscoverTrack {
  artist: string;
  title: string;
  score: number;
  // Seed that contributed most.
  because: string;
}

export interface DiscoverArtist {
  name: string;
  score: number;
  because: string;
}

// "failed" (search error) is not the same as "missing".
export type MatchResult = { status: 'found'; track: ITrack } | { status: 'missing' } | { status: 'failed' };

export interface DiscoverFeed {
  username: string;
  generatedAt: number;
  tracks: DiscoverTrack[];
  artists: DiscoverArtist[];
}

const TOP_SEEDS = 30;
const RECENT_SEEDS = 20;
const ARTIST_SEEDS = 20;
const KNOWN_TRACKS = 1000;
const KNOWN_ARTISTS = 500;
const MAX_PER_ARTIST = 2;
const FEED_TRACKS = 50;
const FEED_ARTISTS = 20;
const FEED_TTL_MS = 6 * 60 * 60 * 1000;
const NO_MATCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// normalising

const stripAccents = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
// Any script counts, or Chinese and Japanese names would all become empty and equal.
const words = (s: string) => s.replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
export const NOISE = /\b(remaster(ed)?|radio edit|single version|album version|edit|mono|stereo|deluxe|explicit|clean|bonus track|feat\.?|ft\.?|featuring|with)\b/i;
export const VARIANT = /\b(live|unplugged|in concert|remix|acoustic|instrumental|karaoke|demo|cover|sped up|slowed|reverb)\b/i;

// "Song (Remastered) - Radio Edit" equals "song"; "Song (Live)" doesn't.
export function normTitle(title: string): string {
  return words(stripAccents(title.toLowerCase())
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (_, inner: string) => (NOISE.test(inner) ? '' : ` ${inner}`))
    .replace(/\s+-\s+(.*)$/, (_, rest: string) => (NOISE.test(rest) ? '' : ` ${rest}`))
    .replace(/&/g, 'and')) || title.toLowerCase().trim();
}

export function normArtist(name: string): string {
  return words(stripAccents(name.toLowerCase())
    .replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/, '')
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')) || name.toLowerCase().trim();
}

const trackKey = (t: { artist: string; title: string }) => `${normArtist(t.artist)}|${normTitle(t.title)}`;

// Results with the same title and one of the artists, and no live/remix unless asked for.
export function matchingTracks(results: ITrack[], wantedTitle: string, wantedArtists: string[]): ITrack[] {
  const title = normTitle(wantedTitle);
  const artists = wantedArtists.map(normArtist);
  const wantsVariant = VARIANT.test(wantedTitle);

  const same = results.filter(r => {
    if (normTitle(r.title) !== title) return false;
    const names = [r.artist, ...(r.artists ?? [])].filter(Boolean).map(a => normArtist(a.name));
    return names.some(n => artists.some(a => n === a || a.startsWith(`${n} `)));
  });
  const sameKind = same.filter(r => VARIANT.test(`${r.title} ${r.version ?? ''}`) === wantsVariant);
  return sameKind.length === 0 && wantsVariant ? same : sameKind;
}

// helpers

// At most `limit` in flight; failures become null.
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const results: (R | null)[] = new Array(items.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (err) {
        logger.warn(`[Discovery] ${(err as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

interface Scored { score: number; because: string; bestContribution: number }

// Highest raw score per seed, to scale scores to 0..1.
function maxScorePerSeed(items: LbSimilar[]): Map<string, number> {
  const max = new Map<string, number>();
  for (const i of items) max.set(i.seed, Math.max(max.get(i.seed) ?? 0, i.score || 0));
  for (const [k, v] of max) if (v <= 0) max.set(k, 1);
  return max;
}

function addScore<T extends Scored>(map: Map<string, T>, key: string, contribution: number, seed: string, create: () => T) {
  const entry = map.get(key) ?? create();
  entry.score += contribution;
  if (contribution > entry.bestContribution) {
    entry.bestContribution = contribution;
    entry.because = seed;
  }
  map.set(key, entry);
}


class Discovery {
  private feeds = new Map<string, { at: number; feed: Promise<DiscoverFeed> }>();
  // Memory only: a restart clears it.
  private matches = new Map<string, { at: number; track: ITrack | null }>();

  getFeed(user: string, refresh = false): Promise<DiscoverFeed> {
    const key = user.toLowerCase();
    const cached = this.feeds.get(key);
    if (cached && !refresh && Date.now() - cached.at < FEED_TTL_MS) return cached.feed;

    const feed = this.buildFeed(user);
    feed.catch(() => this.feeds.delete(key)); // don't cache failures
    this.feeds.set(key, { at: Date.now(), feed });
    return feed;
  }

  // Seeds come from the last week.
  private async buildFeed(user: string): Promise<DiscoverFeed> {
    const started = Date.now();
    const [top, recent, topArtists, knownTracks, knownArtists] = await Promise.all([
      ListenBrainz.getTopRecordings(user, 'week', TOP_SEEDS),
      ListenBrainz.getRecentListens(user, RECENT_SEEDS),
      ListenBrainz.getTopArtists(user, 'week', ARTIST_SEEDS),
      ListenBrainz.getTopRecordings(user, 'all_time', KNOWN_TRACKS),
      ListenBrainz.getTopArtists(user, 'all_time', KNOWN_ARTISTS),
    ]);

    // Seeds, weighted by plays. Similarity needs a recording MBID.
    const seeds = new Map<string, LbTrack & { mbid: string; weight: number }>();
    for (const t of top) if (t.mbid) seeds.set(t.mbid, { ...t, mbid: t.mbid, weight: Math.log1p(t.listenCount ?? 0) });
    for (const t of recent) if (t.mbid && !seeds.has(t.mbid)) seeds.set(t.mbid, { ...t, mbid: t.mbid, weight: 1 });

    const known = new Set([...knownTracks, ...recent, ...seeds.values()].map(trackKey));

    // Similar tracks, scored by weight(seed) * similarity, with similarity scaled to 0..1 per seed.
    const similar = await ListenBrainz.getSimilarRecordings([...seeds.keys()]);
    const candidates = new Map<string, DiscoverTrack & Scored>();
    const topScore = maxScorePerSeed(similar);
    for (const r of similar) {
      const seed = seeds.get(r.seed);
      if (!seed || !r.artist || !r.name) continue;
      const t = { artist: r.artist, title: r.name };
      const key = trackKey(t);
      if (known.has(key)) continue;
      addScore(candidates, key, seed.weight * (r.score / topScore.get(r.seed)!), `${seed.artist} – ${seed.title}`,
        () => ({ ...t, score: 0, because: '', bestContribution: 0 }));
    }

    const perArtist = new Map<string, number>();
    const tracks: DiscoverTrack[] = [];
    for (const c of [...candidates.values()].sort((a, b) => b.score - a.score)) {
      const a = normArtist(c.artist);
      if ((perArtist.get(a) ?? 0) >= MAX_PER_ARTIST) continue;
      perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
      tracks.push({ artist: c.artist, title: c.title, score: c.score, because: c.because });
      if (tracks.length >= FEED_TRACKS) break;
    }

    // Similar artists you don't already listen to.
    const knownArtistSet = new Set([...knownArtists, ...topArtists].map(a => normArtist(a.name)));
    const artistSeeds = new Map(topArtists.filter(a => a.mbid).map(a => [a.mbid!, a]));
    const similarArtists = await ListenBrainz.getSimilarArtists([...artistSeeds.keys()]);
    const artistCandidates = new Map<string, DiscoverArtist & Scored>();
    const topArtistScore = maxScorePerSeed(similarArtists);
    for (const a of similarArtists) {
      const seed = artistSeeds.get(a.seed);
      const key = normArtist(a.name ?? '');
      if (!seed || !key || knownArtistSet.has(key)) continue;
      addScore(artistCandidates, key, Math.log1p(seed.listenCount ?? 0) * (a.score / topArtistScore.get(a.seed)!), seed.name,
        () => ({ name: a.name, score: 0, because: '', bestContribution: 0 }));
    }
    const artists = [...artistCandidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, FEED_ARTISTS)
      .map(({ name, score, because }) => ({ name, score, because }));

    logger.info(`[Discovery] Feed for ${user}: ${seeds.size} seeds, ${candidates.size} candidates, ${tracks.length} tracks, ${artists.length} artists in ${Date.now() - started}ms`);
    return { username: user, generatedAt: Date.now(), tracks, artists };
  }

  // matching

  private async matchOne(wanted: { artist: string; title: string }): Promise<ITrack | null> {
    const cache = this.matches;
    const key = trackKey(wanted);
    const hit = cache.get(key);
    if (hit && (hit.track || Date.now() - hit.at < NO_MATCH_TTL_MS)) return hit.track;

    const query = `${wanted.artist} ${wanted.title.replace(/\s*[([][^)\]]*[)\]]/g, '')}`;
    let failure: unknown = null;
    for (const source of musicRepository.sources) {
      let results: ITrack[];
      try {
        results = await musicRepository.matchTrack(query, source);
      } catch (err) {
        failure = err; // another source may still have it
        continue;
      }
      const track = matchingTracks(results, wanted.title, [wanted.artist])[0];
      if (track) {
        cache.set(key, { at: Date.now(), track });
        return track;
      }
    }
    // Throw instead of caching it as missing: the source that failed might have it.
    if (failure) throw failure;
    cache.set(key, { at: Date.now(), track: null });
    return null;
  }

  // Looks each suggestion up on Tidal/Qobuz.
  async match(items: { artist: string; title: string }[]): Promise<MatchResult[]> {
    const results = await mapLimit(items, 2, async (item): Promise<MatchResult> => {
      const track = await this.matchOne(item);
      return track ? { status: 'found', track } : { status: 'missing' };
    });
    return results.map(r => r ?? { status: 'failed' }); // null = search threw
  }
}

declare global {
  var discovery: Discovery;
}

if (!global.discovery) {
  global.discovery = new Discovery();
}

export default global.discovery;