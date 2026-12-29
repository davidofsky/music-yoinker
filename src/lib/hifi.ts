/* eslint-disable @typescript-eslint/no-explicit-any */
import axios from 'axios';
import Config from './config';
import { ITrack } from '@/app/interfaces/track.interface';
import { IAlbum } from '@/app/interfaces/album.interface';
import { IArtist } from '@/app/interfaces/artist.interface';

export type DownloadTrackSource =
  | { type: 'direct'; url: string; extension?: string; mimeType?: string | null; fetchHeaders?: Record<string, string>; timeoutMs?: number }
  | { type: 'dash'; mimeType?: string | null; initUrl: string; segmentUrls: string[]; extension: string; fetchHeaders?: Record<string, string> };

class Hifi {
  private static readonly DEFAULT_HEADERS = { accept: 'application/vnd.api+json' };
  private static retryDelayInMs = 2000;
  private static hifiSource = 0;

  private static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private static async retryWithSourceCycle<T>(
    operation: (sourceUrl: string) => Promise<T>,
    operationName: string,
  ): Promise<T> {
    const sources = Config.HIFI_SOURCES;
    const totalAttempts = sources.length * Config.DOWNLOAD_MAX_RETRIES;
    let lastError: any = null;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      const currentSource = sources[this.hifiSource % sources.length];
      try {
        logger.info(`[${operationName}] Attempt ${attempt + 1}/${totalAttempts} using source: ${currentSource}`);
        return await operation(currentSource);
      } catch (error) {
        lastError = error;
        logger.error({ err: error }, `[${operationName}] Failed with source ${currentSource}`);

        // Move to next source
        this.hifiSource = (this.hifiSource + 1) % sources.length;

        if (attempt < totalAttempts - 1) {
          await this.sleep(this.retryDelayInMs);
        }
      }
    }
    throw new Error(`[${operationName}] All ${totalAttempts} attempts failed. Last error: ${lastError?.message ?? String(lastError)}`);
  }

  public static async searchAlbum(query: string): Promise<IAlbum[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/search/`, {
        headers: this.DEFAULT_HEADERS,
        params: { al: query }
      });

      const albums: IAlbum[] = result.data.data?.albums?.items || [];

      return this.parseAlbums(albums);
    }, 'SearchAlbum');
  }

  public static async searchArtistAlbums(id: string): Promise<IAlbum[]> {
    return this.searchArtistReleases(id, 'ALBUM', 'SearchArtistAlbums');
  }

  public static async searchArtistSingles(id: string): Promise<IAlbum[]> {
    return this.searchArtistReleases(id, 'SINGLE', 'SearchArtistSingles');
  }

  private static async searchArtistReleases(id: string, type: string, operationName: string): Promise<IAlbum[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/artist/`, {
        headers: this.DEFAULT_HEADERS,
        params: { f: id }
      });

      const allResults: IAlbum[] = result.data.albums.items || [];
      const releases = allResults.filter((album) => album.type === type);

      return this.parseAlbums(releases);
    }, operationName);
  }

  public static async searchArtist(query: string): Promise<IArtist[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/search/`, {
        headers: this.DEFAULT_HEADERS,
        params: { a: query }
      });

      const artists: IArtist[] = result.data.data?.artists?.items || [];
      artists.forEach((artist) => {
        artist.picture = this.resolveArtistPicture(artist.picture);
        artist.source = 'tidal';
      });

      return artists.filter(Boolean);
    }, 'SearchArtist');
  }

  public static async searchTrack(query: string): Promise<ITrack[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/search/`, {
        headers: this.DEFAULT_HEADERS,
        params: { s: query }
      });

      const tracks: ITrack[] = result.data.data?.items || [];

      return this.parseTracks(tracks);
    }, 'SearchTrack');
  }

  public static async searchAlbumTracks(id: string): Promise<ITrack[]> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/album/`, {
        headers: this.DEFAULT_HEADERS,
        params: { id }
      });

      const embeddedTracks: { item: ITrack }[] = result.data.data.items || [];
      const tracks: ITrack[] = embeddedTracks.map(et => { return et.item; });

      return this.parseTracks(tracks).sort((a, b) => a.volumeNumber - b.volumeNumber || a.trackNumber - b.trackNumber);
    }, 'SearchAlbumTracks');
  }

  public static async downloadTrack(id: string, quality: 'LOSSLESS' | 'HIGH' = 'LOSSLESS'): Promise<DownloadTrackSource> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/track/`, {
        headers: this.DEFAULT_HEADERS,
        params: {
          id,
          quality
        },
        timeout: 30000
      });

      const { manifestMimeType, manifest, assetPresentation } = result.data.data;
      if (assetPresentation !== 'FULL') {
        throw new Error(`[DownloadTrack] Asset presentation is not FULL: ${assetPresentation}`);
      }

      const decodedManifest = manifest ? atob(manifest) : '';

      if (!decodedManifest) {
        throw new Error('[DownloadTrack] Empty manifest received from server');
      } else if (manifestMimeType === 'application/vnd.tidal.bts') {
        const parsed = JSON.parse(decodedManifest);
        const url = parsed?.urls?.[0];
        return { type: 'direct', url, extension: '.flac', mimeType: manifestMimeType };
      } else if (manifestMimeType === 'application/dash+xml') {
        return this.parseDashManifest(decodedManifest, manifestMimeType);
      } else {
        throw new Error(`[DownloadTrack] Unsupported manifest mime type: ${manifestMimeType}`);
      }
    }, 'DownloadTrack');
  }

  private static parseDashManifest(manifestXml: string, manifestMimeType?: string | null): DownloadTrackSource {
    const initMatch = manifestXml.match(/initialization="([^"]+)"/i);
    const mediaMatch = manifestXml.match(/media="([^"]+)"/i);
    if (!initMatch || !mediaMatch) {
      throw new Error('[DownloadTrack] DASH manifest missing initialization or media template');
    }

    const initUrl = initMatch[1].replace(/&amp;/g, '&');
    const mediaTemplate = mediaMatch[1].replace(/&amp;/g, '&');
    const startNumber = Number(manifestXml.match(/startNumber="(\d+)"/i)?.[1] || '1');

    const timelineMatches = Array.from(manifestXml.matchAll(/<S[^>]*d="(\d+)"(?:[^>]*r="(-?\d+)")?[^>]*>/gi));
    const segmentUrls: string[] = [];
    let segmentIndex = startNumber;

    for (const match of timelineMatches) {
      const repeat = Number(match[2] ?? '0');
      const count = 1 + (Number.isFinite(repeat) ? repeat : 0);
      for (let i = 0; i < count; i++) {
        segmentUrls.push(mediaTemplate.replace('$Number$', String(segmentIndex++)));
      }
    }

    if (segmentUrls.length === 0) {
      segmentUrls.push(mediaTemplate.replace('$Number$', String(segmentIndex)));
    }

    const templateExtMatch = mediaTemplate.match(/\.([a-z0-9]+)(?:\?|$)/i);
    const codecs = manifestXml.match(/codecs="([^"]+)"/i)?.[1]?.toLowerCase() ?? '';
    const extension = codecs.includes('flac')
      ? '.flac'
      : (templateExtMatch ? `.${templateExtMatch[1]}` : '.mp4');

    return {
      type: 'dash',
      mimeType: manifestMimeType,
      initUrl,
      segmentUrls,
      extension
    };
  }

  public static async downloadAlbum(id: string): Promise<IAlbum> {
    return this.retryWithSourceCycle(async (sourceUrl) => {
      const result = await axios.get(`${sourceUrl}/album/`, {
        headers: this.DEFAULT_HEADERS,
        params: { id }
      });
      logger.info(result.data.data)

      return result.data.data;
    }, 'DownloadAlbum');
  }

  private static removeDoubleAlbums(albums: IAlbum[]): IAlbum[] {
    const map = new Map<string, IAlbum>();

    for (const a of albums) {
      const artistNames = (a.artists || []).map(ar => (ar.name || ar.id || '').toString().toLowerCase()).sort().join('|');
      const title = (a.title || '').toString().toLowerCase().trim().split(/\s+/).join(' ');
      let year = '';

      if (a.releaseDate) {
        const d = new Date(a.releaseDate);
        const t = d.getTime();
        if (Number.isFinite(t)) year = String(d.getFullYear());
        else year = String(a.releaseDate).trim();
      }

      const key = `${artistNames}::${title}::${year}`;
      if (!map.has(key)) map.set(key, a);
    }

    logger.info(`[RemoveDoubleAlbums] Reduced from ${albums.length} to ${map.size} albums.`);

    return Array.from(map.values());
  }

  private static resolveArtistPicture(picture: string): string {
    return picture ? `https://resources.tidal.com/images/${picture.replaceAll('-', '/')}/750x750.jpg` : '/david.jpeg';
  }

  private static parseAlbums(albums: IAlbum[]): IAlbum[] {
    albums.forEach((album: IAlbum) => {
      album.artwork = album.cover ? `https://resources.tidal.com/images/${album.cover.replaceAll('-', '/')}/640x640.jpg` : '';
      album.artists.forEach((artist) => {
        artist.picture = this.resolveArtistPicture(artist.picture);
      });
    });
    return this.removeDoubleAlbums(albums.filter(Boolean));
  }

  private static parseTracks(tracks: ITrack[]): ITrack[] {
    tracks.forEach((track) => {
      track.artwork = track.album.cover ? `https://resources.tidal.com/images/${track.album.cover.replaceAll('-', '/')}/640x640.jpg` : '';
    });
    return tracks.filter(Boolean);
  }
}

export default Hifi;
