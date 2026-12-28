import ListenBrainz, { LbSimilar } from './listenbrainz';
import MusicBrainz from './musicbrainz';
import musicRepository from './music.repository';
import { mapLimit, normArtist } from './discovery';
import { IArtist } from '@/app/interfaces/artist.interface';

// Artists that ListenBrainz listeners play together with a given artist, looked up on the music sources.
class SimilarArtists {
  private static readonly LIMIT = 20;
  private static readonly CONCURRENCY = 4;
  private static readonly MAX_CACHED = 200;
  // Memory only: a restart clears it.
  private static cache = new Map<string, IArtist[]>();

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
    const mbids = (await MusicBrainz.searchArtists(name)).filter(a => normArtist(a.name) === wanted).map(a => a.id);

    const bySeed = new Map<string, LbSimilar[]>();
    for (const similar of await ListenBrainz.getSimilarArtists(mbids)) {
      bySeed.set(similar.seed, [...(bySeed.get(similar.seed) ?? []), similar]);
    }
    // Several artists can share a name: take the one with the most listening behind it.
    const total = (list: LbSimilar[]) => list.reduce((sum, a) => sum + a.score, 0);
    const [best = []] = [...bySeed.values()].sort((a, b) => total(b) - total(a));
    return best.sort((a, b) => b.score - a.score);
  }

  private static async findAll(names: string[], preferredSource?: string | null) {
    const sources = [...musicRepository.sources].sort((a, b) => Number(b === preferredSource) - Number(a === preferredSource));
    // A source that is down would otherwise be retried for every artist.
    const failed = new Set<string>();

    const found = await mapLimit(names, this.CONCURRENCY, async name => {
      for (const source of sources) {
        if (failed.has(source)) continue;
        try {
          const match = (await musicRepository.matchArtist(name, source)).find(a => normArtist(a.name) === normArtist(name));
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
