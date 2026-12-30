import axios from 'axios';
import Config from './config';
import logger from './logger';
import { ITrack } from '@/app/interfaces/track.interface';
import { IAlbum } from '@/app/interfaces/album.interface';
import { IArtist, ISimpleArtist } from '@/app/interfaces/artist.interface';
import { DownloadTrackSource } from './hifi';
import NoLosslessError from './noLosslessError';

// Client for a hosted NeteaseCloudMusicApi, e.g. https://ncm.squid.wtf/api

interface NeteaseArtist {
  id: number;
  name: string;
  picUrl?: string | null;
  img1v1Url?: string | null;
}

interface NeteaseAlbum {
  id: number;
  name: string;
  type?: string; // 'EP', 'Single', or a Chinese label for albums
  size?: number;
  publishTime?: number;
  picUrl?: string | null;
  company?: string | null;
  artist?: NeteaseArtist;
  artists?: NeteaseArtist[];
}

interface NeteaseSong {
  id: number;
  name: string;
  ar?: NeteaseArtist[];
  al?: { id: number; name: string; picUrl?: string | null };
  dt?: number; // milliseconds
  no?: number;
  cd?: string;
  publishTime?: number;
  mark?: number;
  sq?: object | null;
  hr?: object | null;
}

interface NeteaseSongUrl {
  url: string | null;
  type: string | null;
  freeTrialInfo: unknown;
}

export interface AlbumDetails {
  albumArtist: string;
  releaseDate: string;
  copyright: string;
}

// Search types of /search
const SONG = 1;
const ALBUM = 10;
const ARTIST = 100;

const EXPLICIT_MARK = 1048576;

class Netease {
  private static readonly RETRY_DELAY_MS = 2000;
  private static readonly TIMEOUT_MS = 30000;
  private static readonly SEARCH_TIMEOUT_MS = 8000;
  private static readonly MAX_CACHED_ALBUMS = 20;
  private static readonly SEARCH_LIMIT = 30;
  private static readonly RELEASES_PAGE_SIZE = 100;
  private static readonly RELEASES_MAX_PAGES = 10;
  private static sourceIndex = 0;

  // quick: for searches, which hold up the results of the other providers. One short try per source.
  private static async get<T>(path: string, params: Record<string, string | number>, quick = false): Promise<T> {
    const sources = Config.NETEASE_SOURCES;
    if (sources.length === 0) throw new Error('[Netease] No NetEase sources configured');
    const totalAttempts = sources.length * (quick ? 1 : Config.DOWNLOAD_MAX_RETRIES);
    const timeout = quick ? this.SEARCH_TIMEOUT_MS : this.TIMEOUT_MS;
    let lastError = '';

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      const source = sources[this.sourceIndex % sources.length];
      try {
        logger.info(`[Netease] GET ${path}, attempt ${attempt + 1}/${totalAttempts} using source: ${source}`);
        const { data } = await axios.get<T & { code?: number }>(`${source}${path}`, { params, timeout });
        // Errors can also arrive as HTTP 200 with another code in the body.
        if (data?.code !== 200) throw new Error(`Unexpected response code: ${data?.code}`);
        return data;
      } catch (error) {
        lastError = (error as Error)?.message ?? String(error);
        logger.error(`[Netease] ${path} failed with source ${source}: ${lastError}`);
        this.sourceIndex = (this.sourceIndex + 1) % sources.length;
        if (!quick && attempt < totalAttempts - 1) await new Promise(resolve => setTimeout(resolve, this.RETRY_DELAY_MS));
      }
    }
    throw new Error(`[Netease] ${path}: all ${totalAttempts} attempts failed. Last error: ${lastError}`);
  }

  private static async search<T>(keywords: string, type: number, limit: number): Promise<T | undefined> {
    return (await this.get<{ result?: T }>('/search', { keywords, type, limit }, true)).result;
  }

  public static async searchAlbum(query: string): Promise<IAlbum[]> {
    const result = await this.search<{ albums?: NeteaseAlbum[] }>(query, ALBUM, this.SEARCH_LIMIT);
    return (result?.albums ?? []).map(a => this.mapAlbum(a));
  }

  public static async searchArtist(query: string): Promise<IArtist[]> {
    const result = await this.search<{ artists?: NeteaseArtist[] }>(query, ARTIST, this.SEARCH_LIMIT);
    return (result?.artists ?? []).map(a => this.mapArtist(a));
  }

  // Search results lack artwork and track numbers, so the details are fetched separately.
  public static async searchTrack(query: string, limit = this.SEARCH_LIMIT): Promise<ITrack[]> {
    const result = await this.search<{ songs?: { id: number }[] }>(query, SONG, limit);
    const ids = (result?.songs ?? []).map(s => s.id);
    if (ids.length === 0) return [];
    const { songs } = await this.get<{ songs?: NeteaseSong[] }>('/song/detail', { ids: ids.join(',') }, true);
    return (songs ?? []).map(s => this.mapTrack(s));
  }

  public static async searchAlbumTracks(id: string): Promise<ITrack[]> {
    const { songs, album } = await this.get<{ songs?: NeteaseSong[]; album?: NeteaseAlbum }>('/album', { id });
    return (songs ?? [])
      .map(s => this.mapTrack(s, album))
      .sort((a, b) => a.volumeNumber - b.volumeNumber || a.trackNumber - b.trackNumber);
  }

  private static albumDetails = new Map<number, Promise<AlbumDetails | null>>();

  /**
   * Songs found through search only name their performers, which is wrong for compilations.
   * Null when the lookup fails. Cached, because the tracks of an album are downloaded together.
   */
  public static getAlbumDetails(id: number): Promise<AlbumDetails | null> {
    const cached = this.albumDetails.get(id);
    if (cached) return cached;

    const details = this.get<{ album?: NeteaseAlbum }>('/album', { id }, true)
      .then(({ album }) => album ? {
        albumArtist: album.artist?.name ?? '',
        releaseDate: this.date(album.publishTime),
        copyright: album.company ?? '',
      } : null)
      .catch(() => {
        this.albumDetails.delete(id);
        return null;
      });
    this.albumDetails.set(id, details);
    if (this.albumDetails.size > this.MAX_CACHED_ALBUMS) {
      this.albumDetails.delete(this.albumDetails.keys().next().value!);
    }
    return details;
  }

  public static async searchArtistAlbums(id: string): Promise<IAlbum[]> {
    return (await this.artistReleases(id)).filter(a => a.type === 'ALBUM');
  }

  public static async searchArtistSingles(id: string): Promise<IAlbum[]> {
    return (await this.artistReleases(id)).filter(a => a.type === 'SINGLE');
  }

  private static async artistReleases(id: string): Promise<IAlbum[]> {
    const releases: IAlbum[] = [];
    for (let page = 0; page < this.RELEASES_MAX_PAGES; page++) {
      const { hotAlbums, artist, more } = await this.get<{ hotAlbums?: NeteaseAlbum[]; artist?: NeteaseArtist; more?: boolean }>(
        '/artist/album',
        { id, limit: this.RELEASES_PAGE_SIZE, offset: page * this.RELEASES_PAGE_SIZE }
      );
      releases.push(...(hotAlbums ?? []).map(a => this.mapAlbum(a, artist)));
      if (!more) break;
    }
    return releases;
  }

  public static async downloadTrack(id: string): Promise<DownloadTrackSource> {
    const { url, type } = await this.songUrl(id, 999000);
    // NetEase silently serves a lossy file when there is no lossless one.
    if (type === 'mp3' && Config.ALLOW_LOSSY) return { type: 'direct', url, extension: '.mp3' };
    if (type !== 'flac') throw new NoLosslessError(`[Netease] No lossless version of track ${id}, got: ${type}`);
    return { type: 'direct', url, extension: '.flac' };
  }

  public static async previewTrack(id: string): Promise<DownloadTrackSource> {
    const { url } = await this.songUrl(id, 320000);
    return { type: 'direct', url };
  }

  private static async songUrl(id: string, br: number): Promise<{ url: string; type: string }> {
    const { data } = await this.get<{ data?: NeteaseSongUrl[] }>('/song/url', { id, br });
    const song = data?.[0];
    if (!song?.url) throw new Error(`[Netease] Track ${id} is not available`);
    if (song.freeTrialInfo) throw new Error(`[Netease] Only a trial clip is available for track ${id}`);
    return { url: song.url, type: (song.type ?? '').toLowerCase() };
  }

  private static image(url?: string | null): string {
    return url ? `${url.replace(/^http:/, 'https:')}?param=640y640` : '';
  }

  private static date(timestamp?: number): string {
    // Release dates are midnight in China, which is still the day before in UTC.
    return timestamp && timestamp > 0 ? new Date(timestamp + 8 * 3600 * 1000).toISOString().slice(0, 10) : '';
  }

  private static mapSimpleArtist(a?: NeteaseArtist): ISimpleArtist {
    return { id: a?.id ?? 0, name: a?.name ?? '', handle: null, type: 'MAIN', picture: this.image(a?.picUrl) };
  }

  private static mapArtist(a: NeteaseArtist): IArtist {
    return {
      ...this.mapSimpleArtist(a),
      picture: this.image(a.picUrl || a.img1v1Url) || '/david.jpeg',
      source: 'netease',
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

  // pageArtist: the artist whose releases are listed; only that object reliably has a picture.
  private static mapAlbum(a: NeteaseAlbum, pageArtist?: NeteaseArtist): IAlbum {
    const artists = a.artists?.length ? a.artists : [a.artist];
    return {
      id: a.id,
      title: a.name,
      cover: '',
      vibrantColor: '',
      videoCover: null,
      artwork: this.image(a.picUrl),
      isDownloaded: false,
      source: 'netease',
      duration: 0,
      streamReady: true,
      payToStream: false,
      adSupportedStreamReady: false,
      djReady: false,
      stemReady: false,
      streamStartDate: '',
      allowStreaming: true,
      premiumStreamingOnly: false,
      numberOfTracks: a.size ?? 0,
      numberOfVideos: 0,
      numberOfVolumes: 1,
      releaseDate: this.date(a.publishTime),
      copyright: a.company ?? '',
      type: /single|^ep/i.test(a.type ?? '') ? 'SINGLE' : 'ALBUM',
      version: null,
      url: '',
      explicit: false,
      upc: '',
      popularity: 0,
      audioQuality: 'LOSSLESS',
      audioModes: [],
      mediaMetadata: { tags: [] },
      upload: false,
      artists: artists.map(ar => this.mapSimpleArtist(pageArtist && ar?.id === pageArtist.id ? pageArtist : ar)),
    };
  }

  private static mapTrack(s: NeteaseSong, album?: NeteaseAlbum): ITrack {
    const artists = (s.ar?.length ? s.ar : [album?.artist]).map(a => this.mapSimpleArtist(a));
    return {
      id: s.id,
      title: s.name,
      duration: Math.round((s.dt ?? 0) / 1000),
      trackNumber: s.no ?? 0,
      volumeNumber: parseInt(s.cd ?? '', 10) || 1,
      version: null,
      copyright: album?.company ?? '',
      isrc: '',
      explicit: Math.floor((s.mark ?? 0) / EXPLICIT_MARK) % 2 === 1, // mark exceeds 32 bits, so no `&`
      audioQuality: s.hr ? 'HI_RES' : s.sq ? 'LOSSLESS' : 'HIGH',
      artist: artists[0],
      artists,
      album: {
        id: s.al?.id ?? album?.id ?? 0,
        title: s.al?.name || album?.name || '',
        cover: '',
        vibrantColor: '',
        videoCover: null,
      },
      releaseDate: this.date(album?.publishTime ?? s.publishTime),
      albumArtist: album?.artist?.name || artists[0].name,
      artwork: this.image(s.al?.picUrl || album?.picUrl),
      isDownloaded: false,
      source: 'netease',
      replayGain: 0,
      peak: 0,
      allowStreaming: true,
      streamReady: true,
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
}

export default Netease;
