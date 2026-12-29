import ListenBrainz, { LbSimilar } from './listenbrainz';
import MusicBrainz from './musicbrainz';
import musicRepository from './music.repository';
import { mapLimit, normArtist } from './discovery';
import { IArtist } from '@/app/interfaces/artist.interface';
import { MusicSource } from '@/app/interfaces/source.interface';

// Artists that ListenBrainz listeners play together with a given artist, looked up on the music sources.
class SimilarArtists {
  private static readonly LIMIT = 20;
  private static readonly CONCURRENCY = 4;
  private static readonly MAX_CACHED = 200;
  private static readonly MAX_NAMESAKES = 10;
  private static readonly MAX_CACHED_MATCHES = 5000;
  // Memory only: a restart clears it.
  private static cache = new Map<string, IArtist[]>();
  // Per source and name; null when the source doesn't have the artist.
  private static matches = new Map<string, IArtist | null>();

  // preferredSource: searched first, so you stay on the source you are browsing.
  public static async get(name: string, preferredSource?: string | null): Promise<IArtist[]> {
    const key = `${preferredSource ?? ''}|${normArtist(name)}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const names = (await this.similarTo(name)).slice(0, this.LIMIT).map(a => a.name);
    const { artists, complete } = await this.findAll(names, preferredSource);

    // With a failed search the list may be missing artists, so the next visit tries again.
    if (complete) {
      this.cache.set(key, artists);
      if (this.cache.size > this.MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    }
    return artists;
  }

  // Most similar first.
  private static async similarTo(name: string): Promise<LbSimilar[]> {
    const wanted = normArtist(name);
    const results = await MusicBrainz.searchArtists(name);
    const named = results.filter(a => normArtist(a.name) === wanted);
    const aliased = results.filter(a => !named.includes(a) && a.aliases?.some(alias => normArtist(alias.name) === wanted));

    const similar = await this.mostListened(named.map(a => a.id));
    return similar.length > 0 ? similar : this.mostListened(aliased.map(a => a.id));
  }

  // Several artists can share a name: take the one with the most listening behind it.
  private static async mostListened(mbids: string[]): Promise<LbSimilar[]> {
    // One request each: in a combined one, an artist similar to several of them is credited to only one.
    const lists = await Promise.all(mbids.slice(0, this.MAX_NAMESAKES).map(id => ListenBrainz.getSimilarArtists([id])));
    const total = (list: LbSimilar[]) => list.reduce((sum, a) => sum + a.score, 0);
    const [best = []] = lists.sort((a, b) => total(b) - total(a));
    return best.sort((a, b) => b.score - a.score);
  }

  private static async findOn(source: MusicSource, name: string): Promise<IArtist | null> {
    const wanted = normArtist(name);
    const key = `${source}|${wanted}`;
    const known = this.matches.get(key);
    if (known !== undefined) return known;

    const match = (await musicRepository.matchArtist(name, source)).find(a => normArtist(a.name) === wanted) ?? null;
    this.matches.set(key, match);
    if (this.matches.size > this.MAX_CACHED_MATCHES) this.matches.delete(this.matches.keys().next().value!);
    return match;
  }

  private static async findAll(names: string[], preferredSource?: string | null) {
    const sources = [...musicRepository.sources].sort((a, b) => Number(b === preferredSource) - Number(a === preferredSource));
    // A source that is down or at its search limit would otherwise be retried for every artist.
    const failed = new Set<MusicSource>();

    const found = await mapLimit(names, this.CONCURRENCY, async name => {
      for (const source of sources) {
        // Names that were looked up before cost nothing.
        if (failed.has(source) && !this.matches.has(`${source}|${normArtist(name)}`)) continue;
        try {
          const match = await this.findOn(source, name);
          if (match) return match;
        } catch (err) {
          failed.add(source);
          logger.warn(`[SimilarArtists] Skipping ${source}: ${(err as Error).message}`);
        }
      }
      return null;
    });

    const artists = found.filter(a => a !== null);
    if (artists.length === 0 && failed.size > 0) throw new Error('[SimilarArtists] No source could be searched');
    return { artists, complete: failed.size === 0 };
  }
}

export default SimilarArtists;
