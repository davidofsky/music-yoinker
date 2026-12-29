import axios from 'axios';
import Config from './config';
import RateLimitError from './rateLimitError';
import { ITrack } from '@/app/interfaces/track.interface';
import { IAlbum } from '@/app/interfaces/album.interface';
import { IArtist } from '@/app/interfaces/artist.interface';
import { DownloadTrackSource } from './hifi';

interface QobuzImage {
  small?: string;
  thumbnail?: string;
  large?: string;
  back?: string | null;
}

interface QobuzArtistImage {
  small?: string;
  medium?: string;
  large?: string;
  extralarge?: string;
  mega?: string;
}

interface QobuzAlbum {
  id: number;
  title: string;
  version?: string | null;
  duration: number;
  tracks_count: number;
  release_date_original?: string;
  dates?: { original?: string };
  image: QobuzImage;
  artist: { id: number; name: string };
  artists?: Array<{ id: number; name: string; roles?: string[] }>;
  upc?: string;
  parental_warning: boolean;
  streamable: boolean;
  hires?: boolean;
  copyright?: string;
}

interface QobuzTrack {
  id: number;
  title: string;
  version?: string | null;
  duration: number;
  track_number: number;
  media_number: number;
  isrc?: string;
  copyright?: string;
  parental_warning: boolean;
  streamable: boolean;
  hires?: boolean;
  performer: { id: number; name: string };
  album: QobuzAlbum;
}

interface QobuzArtist {
  id: number;
  name: string;
  image: QobuzArtistImage | null;
}

interface QobuzSearchResults {
  albums?: { items: QobuzAlbum[] };
  tracks?: { items: QobuzTrack[] };
  artists?: { items: QobuzArtist[] };
}

interface FetchedQobuzAlbum extends QobuzAlbum {
  tracks: { items: QobuzTrack[] };
}

interface QobuzReleasesResult {
  items: QobuzAlbum[];
}

// Thrown instead of sending a search that the source would refuse.
class SearchLimitError extends Error {}

class QobuzDl {
  private static retryDelayInMs = 2000;
  private static qobuzSource = 0;

  private static getHeaders(): Record<string, string> {
    const cookies = Config.QOBUZ_DL_COOKIES;
    const now = Date.now();
    return { 'Cookie': cookies || `captcha_verified_at=${now}; download_captcha_verified_at=${now}` };
  }

  private static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private static async retryWithSourceCycle<T>(
    operation: (sourceUrl: string) => Promise<T>,
    operationName: string,
  ): Promise<T> {
    const sources = Config.QOBUZ_DL_SOURCES;
    if (sources.length === 0) throw new Error(`[${operationName}] No Qobuz-DL sources configured`);
    const totalAttempts = sources.length * Config.DOWNLOAD_MAX_RETRIES;
    let lastError: unknown = null;
    const limited = new Map<string, RateLimitError>();

    for (let attempt = 0; attempt < totalAttempts && limited.size < sources.length; attempt++) {
      const currentSource = sources[this.qobuzSource % sources.length];
      if (limited.has(currentSource)) {
        this.qobuzSource = (this.qobuzSource + 1) % sources.length;
        continue;
      }
      try {
        logger.info(`[${operationName}] Attempt ${attempt + 1}/${totalAttempts} using source: ${currentSource}`);
        return await operation(currentSource);
      } catch (error) {
        lastError = error;
        const axiosBody = (error as { response?: { data?: unknown } })?.response?.data;
        const reason = axiosBody ? JSON.stringify(axiosBody) : (error as Error)?.message;
        logger.error(`[${operationName}] Failed with source ${currentSource}: ${reason}`);
        this.qobuzSource = (this.qobuzSource + 1) % sources.length;
        if (error instanceof RateLimitError) {
          limited.set(currentSource, error);
        } else if (attempt < totalAttempts - 1 && !(error instanceof SearchLimitError)) {
          await this.sleep(this.retryDelayInMs);
        }
      }
    }
    if (limited.size > 0) {
      const errors = [...limited.values()];
      errors.sort((a, b) => a.retryAt - b.retryAt);
      throw errors[0];
    }
    throw new Error(`[${operationName}] All ${totalAttempts} attempts failed. Last error: ${(lastError as Error)?.message ?? String(lastError)}`);
  }

 
  // do multiple searches so you get more results
  private static readonly SEARCH_PAGES = 3;
  private static readonly SEARCH_PAGE_SIZE = 10;
  private static readonly SEARCH_CACHE_TTL_MS = 30_000;

  // arcod refuses the 14th search within a minute and the 160th within an hour, and refused searches
  // count too. The pages of one search count once.
  private static readonly MAX_SEARCHES_PER_MINUTE = 13;
  private static readonly MAX_SEARCHES_PER_HOUR = 159;
  // Background lookups leave this many searches a minute for the user.
  private static readonly RESERVED_FOR_USER = 5;
  private static searchTimes = new Map<string, number[]>();

  private static countSearch(sourceUrl: string, background: boolean) {
    const now = Date.now();
    const times = (this.searchTimes.get(sourceUrl) ?? []).filter(t => now - t < 60 * 60_000);
    const lastMinute = times.filter(t => now - t < 60_000).length;
    const reserved = background ? this.RESERVED_FOR_USER : 0;
    if (lastMinute >= this.MAX_SEARCHES_PER_MINUTE - reserved || times.length >= this.MAX_SEARCHES_PER_HOUR - reserved) {
      throw new SearchLimitError('Search limit reached');
    }
    this.searchTimes.set(sourceUrl, [...times, now]);
  }

  // One response holds albums, tracks and artists, but searchAlbum/searchArtist/searchTrack each
  // ask for it and the repository runs all three at once: nine identical requests per search,
  // against a source with a strict search limit. Sharing the in-flight promise collapses them.
  private static searchCache = new Map<string, { at: number; pages: Promise<QobuzSearchResults[]> }>();

  private static async searchPages(sourceUrl: string, query: string, pageCount = this.SEARCH_PAGES, background = false): Promise<QobuzSearchResults[]> {
    const key = `${sourceUrl}|${pageCount}|${query}`;
    const now = Date.now();

    for (const [k, v] of this.searchCache) {
      if (now - v.at > this.SEARCH_CACHE_TTL_MS) this.searchCache.delete(k);
    }

    const cached = this.searchCache.get(key);
    if (cached) return cached.pages;

    this.countSearch(sourceUrl, background);
    const pages = Promise.all(
      Array.from({ length: pageCount }, async (_, page) => {
        const result = await axios.get<{ success: boolean; data: QobuzSearchResults }>(`${sourceUrl}/api/get-music`, {
          params: { q: query, offset: page * this.SEARCH_PAGE_SIZE },
          headers: this.getHeaders()
        });
        return result.data.data;
      })
    );

    // A failed search must not stay cached, or the retry replays the same rejection.
    pages.catch(() => this.searchCache.delete(key));
    this.searchCache.set(key, { at: now, pages });
    return pages;
  }

  public static async searchAlbum(query: string, pageCount = this.SEARCH_PAGES): Promise<IAlbum[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const pages = await this.searchPages(sourceUrl, query, pageCount);
      return pages.flatMap(p => p?.albums?.items || []).map(a => this.mapAlbum(a));
    }, 'QobuzSearchAlbum');
  }

  public static async searchArtist(query: string, pageCount = this.SEARCH_PAGES, background = false): Promise<IArtist[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const pages = await this.searchPages(sourceUrl, query, pageCount, background);
      return pages.flatMap(p => p?.artists?.items || []).map(a => this.mapArtist(a));
    }, 'QobuzSearchArtist');
  }

  // pageCount 1 = a single request.
  public static async searchTrack(query: string, pageCount = this.SEARCH_PAGES): Promise<ITrack[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const pages = await this.searchPages(sourceUrl, query, pageCount);
      return pages.flatMap(p => p?.tracks?.items || []).map(t => this.mapTrack(t));
    }, 'QobuzSearchTrack');
  }

  public static async searchAlbumTracks(id: string): Promise<ITrack[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get<{ success: boolean; data: FetchedQobuzAlbum }>(`${sourceUrl}/api/get-album`, {
        params: { album_id: id },
        headers: this.getHeaders()
      });
      const album = result.data.data;
      return (album?.tracks?.items || [])
        .map(t => this.mapTrack(t, album))
        .sort((a, b) => a.volumeNumber - b.volumeNumber || a.trackNumber - b.trackNumber);
    }, 'QobuzSearchAlbumTracks');
  }

  public static async searchArtistAlbums(id: string): Promise<IAlbum[]> {
    return this.searchArtistReleases(id, 'album', 'QobuzSearchArtistAlbums');
  }

  public static async searchArtistSingles(id: string): Promise<IAlbum[]> {
    // release_type value mirrors the verified 'album' one; unconfirmed against
    // the live Qobuz API since this provider isn't enabled in this environment.
    return this.searchArtistReleases(id, 'epSingle', 'QobuzSearchArtistSingles');
  }

  private static async searchArtistReleases(id: string, releaseType: string, operationName: string): Promise<IAlbum[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get<{ success: boolean; data: QobuzReleasesResult }>(`${sourceUrl}/api/get-releases`, {
        params: { artist_id: id, release_type: releaseType, limit: 500 },
        headers: this.getHeaders()
      });
      return (result.data.data?.items || []).map(a => this.mapAlbum(a));
    }, operationName);
  }

  /**
   * The stream endpoint is account-gated: the site's own /api/auth/login issues a
   * session token (a JWT) that its API accepts. Sessions are kept per source.
   */
  private static sessions = new Map<string, { token: string; expiresAt: number }>();

  private static async getAccessToken(sourceUrl: string): Promise<string> {
    const session = this.sessions.get(sourceUrl);
    if (session && Date.now() < session.expiresAt) return session.token;

    if (!Config.QOBUZ_DL_EMAIL || !Config.QOBUZ_DL_PASSWORD) {
      throw new Error('QOBUZ_DL_EMAIL and QOBUZ_DL_PASSWORD are not configured.');
    }

    const result = await axios.post<{ token: string }>(
      `${sourceUrl}/api/auth/login`,
      { email: Config.QOBUZ_DL_EMAIL, password: Config.QOBUZ_DL_PASSWORD },
      { headers: { 'Content-Type': 'application/json' }, timeout: 30000 }
    );

    const token = result.data?.token;
    if (!token) throw new Error('[QobuzLogin] No token returned');

    // Read the expiry from the JWT and renew a minute early so a token can't expire mid-download.
    let exp = 0;
    try {
      exp = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp || 0;
    } catch { /* not a JWT: fall back to an hour */ }
    const expiresAt = (exp ? exp * 1000 : Date.now() + 3600 * 1000) - 60 * 1000;
    this.sessions.set(sourceUrl, { token, expiresAt });
    return token;
  }

  public static async downloadTrack(id: string, quality = Config.QOBUZ_DL_QUALITY): Promise<DownloadTrackSource> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const token = await this.getAccessToken(sourceUrl);
      try {
        const result = await axios.get<{ url: string }>(`${sourceUrl}/api/player/stream/${id}`, {
          params: { quality },
          headers: { Authorization: `Bearer ${token}` },
          timeout: 30000
        });
        const url = result.data?.url;
        if (!url) throw new Error('[QobuzDownloadTrack] No URL returned from server');
        return {
          type: 'direct' as const,
          url,
          extension: '.flac',
          fetchHeaders: {
            'Origin': sourceUrl,
            'Referer': `${sourceUrl}/`,
          }
        };
      } catch (e) {
        // Drop a rejected token so the next attempt logs in again.
        if (axios.isAxiosError(e) && e.response?.status === 401) this.sessions.delete(sourceUrl);
        if (axios.isAxiosError(e) && e.response?.status === 429) {
          throw RateLimitError.fromHeader(`[QobuzDownloadTrack] Rate limited by ${sourceUrl}`, e.response.headers['retry-after']);
        }
        throw e;
      }
    }, 'QobuzDownloadTrack');
  }

  private static mapAlbum(a: QobuzAlbum): IAlbum {
    const artwork = a.image?.large || a.image?.small || '';
    const rawArtists = a.artists?.length
      ? a.artists.map(ar => ({ id: ar.id, name: ar.name, handle: null, type: 'MAIN', picture: '' }))
      : [{ id: a.artist.id, name: a.artist.name, handle: null, type: 'MAIN', picture: '' }];

    return {
      id: a.id,
      title: a.title,
      cover: '',
      vibrantColor: '',
      videoCover: null,
      artwork,
      isDownloaded: false,
      source: 'qobuz',
      duration: a.duration || 0,
      streamReady: a.streamable,
      payToStream: false,
      adSupportedStreamReady: false,
      djReady: false,
      stemReady: false,
      streamStartDate: '',
      allowStreaming: a.streamable,
      premiumStreamingOnly: false,
      numberOfTracks: a.tracks_count || 0,
      numberOfVideos: 0,
      numberOfVolumes: 1,
      releaseDate: a.release_date_original || a.dates?.original || '',
      copyright: a.copyright || '',
      type: 'ALBUM',
      version: a.version || null,
      url: '',
      explicit: a.parental_warning,
      upc: a.upc || '',
      popularity: 0,
      audioQuality: a.hires ? 'HI_RES' : 'LOSSLESS',
      audioModes: [],
      mediaMetadata: { tags: [] },
      upload: false,
      artists: rawArtists,
    };
  }

  private static mapTrack(t: QobuzTrack, parentAlbum?: QobuzAlbum): ITrack {
    const image = t.album?.image ?? parentAlbum?.image;
    const artwork = image?.large || image?.small || '';
    const albumTitle = t.album?.title || parentAlbum?.title || '';
    const albumId = t.album?.id || parentAlbum?.id || 0;
    const albumArtist = parentAlbum?.artist?.name || t.album?.artist?.name || t.performer?.name || '';
    const releaseDate = parentAlbum?.release_date_original || t.album?.release_date_original || '';
    return {
      id: t.id,
      title: t.title,
      duration: t.duration || 0,
      trackNumber: t.track_number,
      volumeNumber: t.media_number || 1,
      version: t.version || null,
      copyright: t.copyright || t.album?.copyright || parentAlbum?.copyright || '',
      isrc: t.isrc || '',
      explicit: t.parental_warning,
      audioQuality: (t.hires || parentAlbum?.hires) ? 'HI_RES' : 'LOSSLESS',
      artist: {
        id: t.performer?.id || 0,
        name: t.performer?.name || albumArtist,
        handle: null,
        type: 'MAIN',
        picture: '',
      },
      artists: [{
        id: t.performer?.id || 0,
        name: t.performer?.name || albumArtist,
        handle: null,
        type: 'MAIN',
        picture: '',
      }],
      album: {
        id: albumId,
        title: albumTitle,
        cover: '',
        vibrantColor: '',
        videoCover: null,
      },
      releaseDate,
      albumArtist,
      artwork,
      isDownloaded: false,
      source: 'qobuz',
      replayGain: 0,
      peak: 0,
      allowStreaming: t.streamable,
      streamReady: t.streamable,
      payToStream: false,
      adSupportedStreamReady: false,
      djReady: false,
      stemReady: false,
      streamStartDate: '',
      premiumStreamingOnly: false,
      popularity: 0,
      bpm: 0,
      key: '',
      keyScale: null,
      url: '',
      editable: false,
      audioModes: [],
      mediaMetadata: { tags: [] },
      upload: false,
      accessType: null,
      spotlighted: false,
      mixes: { TRACK_MIX: '' },
    };
  }

  private static mapArtist(a: QobuzArtist): IArtist {
    return {
      id: a.id,
      name: a.name,
      handle: null,
      type: 'MAIN',
      picture: a.image?.large || a.image?.extralarge || a.image?.medium || '/david.jpeg',
      source: 'qobuz',
      artistTypes: [],
      url: '',
      selectedAlbumCoverFallback: null,
      popularity: 0,
      artistRoles: [],
      mixes: { ARTIST_MIX: '' },
      userId: null,
      spotlighted: false,
    };
  }
}

export default QobuzDl;