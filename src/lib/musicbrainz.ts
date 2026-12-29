import { MusicBrainzApi } from 'musicbrainz-api';
import { MbReleaseGroup } from './interfaces';
import Version from './version';

export default class MusicBrainz {
  private static mbApi = new MusicBrainzApi({
    appName: 'music-yoinker',
    appVersion: Version.APP_VERSION,
    appContactInfo: 'https://github.com/davidofsky/music-yoinker',
  });

  private static readonly TIMEOUT_MS = 10_000;
  private static readonly MAX_CACHED_ALBUMS = 50;
  private static readonly SEARCH_ATTEMPTS = 5;
  private static readonly RETRY_DELAY_MS = 1500;
  private static albumGenres = new Map<string, Promise<string[]>>();

  /**
   * Genres for an album; empty when the lookup fails, so it never blocks a download.
   * Tracks of one album download side by side, so they share a single request.
   */
  public static getAlbumGenres(title: string, artist: string, releaseDate: string): Promise<string[]> {
    const year = releaseDate.split('-')[0];
    if (!title || !artist || !year) return Promise.resolve([]);

    const key = JSON.stringify([title, artist, year]);
    const cached = this.albumGenres.get(key);
    if (cached) return cached;

    const genres = this.getGenres(title, artist, year).catch(err => {
      logger.warn(`Genre lookup failed for '${title}' by '${artist}', continuing without genres: ${err?.message ?? err}`);
      this.albumGenres.delete(key); // a failure is not an answer: the next track tries again
      return [];
    });
    this.albumGenres.set(key, genres);
    if (this.albumGenres.size > this.MAX_CACHED_ALBUMS) {
      this.albumGenres.delete(this.albumGenres.keys().next().value!);
    }
    return genres;
  }

  // The client has no timeout of its own, and downloads wait for the genres.
  private static async withTimeout<T>(request: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`MusicBrainz did not answer within ${this.TIMEOUT_MS / 1000}s`)), this.TIMEOUT_MS);
    });
    try {
      return await Promise.race([request, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // Also searches aliases: a Chinese or Japanese artist is often listed under the name in their own script.
  public static async searchArtists(name: string): Promise<{ id: string; name: string; aliases?: { name: string }[] }[]> {
    const phrase = `"${name.replace(/["\\]/g, '\\$&')}"`;
    const query = `artist:${phrase} OR alias:${phrase}`;
    for (let attempt = 1; ; attempt++) {
      const { artists } = await this.withTimeout(this.mbApi.search('artist', { query, limit: 50 }));
      // No list means MusicBrainz was too busy to answer, which usually passes quickly.
      if (artists) return artists;
      if (attempt === this.SEARCH_ATTEMPTS) throw new Error('MusicBrainz returned no search result');
      await new Promise(resolve => setTimeout(resolve, this.RETRY_DELAY_MS));
    }
  }

  public static async getGenres(
    title: string,
    artist: string,
    year: string,
    limit = 6 // mb tags can be added by anyone, so there could potentially be a hundred unwanted tags
  ): Promise<string[]> {
    logger.info(`Retrieving release from MusicBrainz for '${title}' by '${artist}'.`)
    const query = `artist:"${artist}" AND releasegroup:"${title}" AND firstreleasedate:${year}`;
    const result = await this.withTimeout(this.mbApi.search('release-group', { query }));

    // An error response has no list at all, which is not the same as "nothing found".
    if (!result['release-groups']) throw new Error('MusicBrainz returned no search result');

    if (result['release-groups'].length === 0) {
      logger.warn(`Failed to get release from MusicBrainz for '${title}' by '${artist}'.`)
      return [];
    }
    const releaseGroup: MbReleaseGroup = result['release-groups'][0];

    if (!releaseGroup.tags || releaseGroup.tags.length === 0) {
      logger.warn(`No tags included in release from MusicBrainz for '${title}' by '${artist}'.`)
      return [];
    }
    return (releaseGroup.tags ?? [])
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .slice(0, limit)
      .map(g => g.name);
  }
}