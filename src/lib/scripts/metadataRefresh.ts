import { sourceLabel } from '@/app/interfaces/source.interface';
import fs from 'fs';
import path from 'path';
import tmp from 'tmp';
import logger from '../logger';
import musicRepository from '../music.repository';
import Tidal from '../tidal';
import MusicBrainz from '../musicbrainz';
import Netease from '../netease';
import { PegTheFile } from '../pegger';
import Version from '../version';
import { IAlbum } from '../../app/interfaces/album.interface';
import { ITrack } from '../../app/interfaces/track.interface';
import { addMetadata } from './media-commands';

const AUDIO_EXTENSIONS = new Set(['.flac', '.mp3', '.mp4', '.m4a', '.mov']);

export interface RefreshedFileStats {
  scanned: number;
  refreshed: number;
  skipped: number;
  failed: number;
}

interface FileMetadata {
  title?: string;
  album?: string;
  artist?: string;
  albumartist?: string;
  track?: string;
  discnumber?: string;
  source?: string;
  isrc?: string;
  version?: string;
  date?: string;
  genre?: string;
  appversion?: string;
  [key: string]: string | undefined;
}

interface ResolvedTrackMetadata {
  track: ITrack;
  albumArtist: string;
  releaseDate: string;
  genres: string[];
  artwork: string;
}

interface ResolvedAlbumMetadata {
  album: IAlbum;
  albumArtist: string;
  releaseDate: string;
  genres: string[];
  artwork: string;
  tracks: ITrack[];
}

// An album needs more than a matching artist, or another album's tags get written.
const MIN_ALBUM_SCORE = 40;
const MIN_TRACK_SCORE = 25;
// Same title and artist: no need to try the remaining queries.
const SURE_TRACK_SCORE = 90;

class MetadataRefreshService {
  private async extractMetadata(filePath: string): Promise<FileMetadata> {
    return addMetadata(filePath);
  }

  private async scanAudioFiles(dirPath: string): Promise<string[]> {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);

      if (entry.isDirectory()) {
        files.push(...await this.scanAudioFiles(fullPath));
        continue;
      }

      if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(fullPath);
      }
    }

    return files;
  }

  private normalize(value?: string): string {
    return (value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
      .trim();
  }

  // NetEase has the least metadata, so it may not replace the tags of another source.
  private isAllowedSource(source: string | undefined, metadata: FileMetadata): boolean {
    const fileSource = metadata.source?.toLowerCase();
    return source !== 'netease' || !fileSource || fileSource === 'netease';
  }

  private parseNumberTag(value?: string): number | null {
    if (!value) return null;
    const match = String(value).match(/\d+/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private buildSearchQueries(metadata: FileMetadata): string[] {
    const artist = metadata.artist || metadata.albumartist || '';
    const album = metadata.album || '';
    const title = metadata.title || '';

    const queries = [
      [artist, album, title].filter(Boolean).join(' '),
      [artist, album].filter(Boolean).join(' '),
      [artist, title].filter(Boolean).join(' '),
      [album, title].filter(Boolean).join(' '),
      title,
    ];

    return queries
      .map(query => query.trim())
      .filter((query, index, array) => query.length > 0 && array.indexOf(query) === index);
  }

  private buildAlbumSearchQueries(metadata: FileMetadata): string[] {
    const artist = metadata.artist || metadata.albumartist || '';
    const album = metadata.album || '';

    const queries = [
      album,
      [artist, album].filter(Boolean).join(' '),
      [album, artist].filter(Boolean).join(' '),
      artist,
    ];

    return queries
      .map(query => query.trim())
      .filter((query, index, array) => query.length > 0 && array.indexOf(query) === index);
  }

  private scoreTrackCandidate(track: ITrack, metadata: FileMetadata, preferredSource?: string): number {
    let score = 0;
    const source = preferredSource?.toLowerCase();

    if (source && track.source && track.source !== source) {
      score -= 15;
    }

    const trackTitle = this.normalize(track.title);
    const fileTitle = this.normalize(metadata.title);
    const trackArtist = this.normalize(track.artist?.name);
    const fileArtist = this.normalize(metadata.artist || metadata.albumartist);
    const trackAlbum = this.normalize(track.album?.title);
    const fileAlbum = this.normalize(metadata.album);

    if (fileTitle && trackTitle === fileTitle) score += 60;
    else if (fileTitle && trackTitle.includes(fileTitle)) score += 35;
    else if (trackTitle && fileTitle.includes(trackTitle)) score += 25;

    if (fileArtist && trackArtist === fileArtist) score += 30;
    else if (fileArtist && trackArtist.includes(fileArtist)) score += 15;

    if (fileAlbum && trackAlbum === fileAlbum) score += 20;
    else if (fileAlbum && trackAlbum.includes(fileAlbum)) score += 10;

    const fileTrack = this.parseNumberTag(metadata.track);
    const fileDisc = this.parseNumberTag(metadata.discnumber);

    if (fileTrack !== null && fileTrack === track.trackNumber) score += 20;
    if (fileDisc !== null && fileDisc === track.volumeNumber) score += 8;

    if (metadata.isrc && track.isrc && metadata.isrc.toLowerCase() === track.isrc.toLowerCase()) score += 45;

    return score;
  }

  private scoreAlbumCandidate(album: ITrack['album'] & { source?: string }, metadata: FileMetadata): number {
    let score = 0;
    const albumTitle = this.normalize(album.title);
    const fileAlbum = this.normalize(metadata.album);
    const fileArtist = this.normalize(metadata.artist || metadata.albumartist);
    const albumArtist = this.normalize((album as IAlbum).artists?.[0]?.name);

    if (fileAlbum && albumTitle === fileAlbum) score += 50;
    else if (fileAlbum && albumTitle.includes(fileAlbum)) score += 25;
    else if (albumTitle && fileAlbum.includes(albumTitle)) score += 15;

    if (fileArtist && albumArtist === fileArtist) score += 30;
    else if (fileArtist && albumArtist.includes(fileArtist)) score += 15;

    return score;
  }

  private async resolveTrackBySearch(metadata: FileMetadata): Promise<ITrack | null> {
    const queries = this.buildSearchQueries(metadata);
    const preferredSource = metadata.source?.toLowerCase();
    const fileTitle = this.normalize(metadata.title);
    let best: { track: ITrack; score: number } | null = null;

    for (const query of queries) {
      for (const track of await musicRepository.searchTrack(query)) {
        if (!this.isAllowedSource(track.source, metadata)) continue;
        // A track number alone says nothing here: searches also return unrelated songs.
        const title = this.normalize(track.title);
        if (fileTitle && (!title || (!title.includes(fileTitle) && !fileTitle.includes(title)))) continue;

        const score = this.scoreTrackCandidate(track, metadata, preferredSource);
        if (!best || score > best.score) best = { track, score };
      }
      if (best && best.score >= SURE_TRACK_SCORE) break;
    }

    return best && best.score >= MIN_TRACK_SCORE ? best.track : null;
  }

  private selectTrackFromAlbum(metadata: FileMetadata, albumTracks: ITrack[]): { track: ITrack; score: number } | null {
    const targetTrack = this.parseNumberTag(metadata.track);
    const targetDisc = this.parseNumberTag(metadata.discnumber);
    const normalizedTitle = this.normalize(metadata.title);
    const preferredSource = metadata.source?.toLowerCase();

    const rankedTracks = albumTracks
      .map(track => {
        let score = 0;

        if (preferredSource && track.source && track.source !== preferredSource) {
          score -= 10;
        }

        if (targetTrack !== null && track.trackNumber === targetTrack) score += 50;
        if (targetDisc !== null && track.volumeNumber === targetDisc) score += 15;

        const trackTitle = this.normalize(track.title);
        if (normalizedTitle && trackTitle === normalizedTitle) score += 35;
        else if (normalizedTitle && trackTitle.includes(normalizedTitle)) score += 20;
        else if (trackTitle && normalizedTitle.includes(trackTitle)) score += 10;

        return { track, score };
      })
      .sort((a, b) => b.score - a.score);

    const bestTrack = rankedTracks[0];
    if (!bestTrack || bestTrack.score < 20) return null;

    return bestTrack;
  }

  private async resolveAlbumMetadata(metadata: FileMetadata): Promise<ResolvedAlbumMetadata | null> {
    const queries = this.buildAlbumSearchQueries(metadata);
    let bestAlbum: IAlbum & { source?: string } | null = null;
    let bestScore = -1;

    for (const query of queries) {
      let results: Array<IAlbum & { source?: string }> = [];

      try {
        results = (await musicRepository.searchAlbum(query)).filter(album => this.isAllowedSource(album.source, metadata));
      } catch (error) {
        logger.warn({ err: error }, `[MetadataRefresh] Album search failed for query "${query}"`);
        continue;
      }

      if (results.length === 0) {
        continue;
      }

      const rankedAlbums = results
        .map(album => ({ album, score: this.scoreAlbumCandidate(album, metadata) }))
        .sort((a, b) => b.score - a.score);

      const candidate = rankedAlbums[0];
      if (candidate && candidate.score > bestScore) {
        bestAlbum = candidate.album;
        bestScore = candidate.score;
      }

      if (bestScore >= MIN_ALBUM_SCORE) {
        break;
      }
    }

    if (!bestAlbum || bestScore < MIN_ALBUM_SCORE) return null;

    // Only Tidal results come without a source.
    const tracks = await musicRepository.searchAlbumTracks(String(bestAlbum.id), bestAlbum.source ?? 'tidal');
    if (tracks.length === 0) return null;

    if (bestAlbum.source === 'tidal') {
      const album = await Tidal.getAlbum(String(bestAlbum.id));
      return {
        album: bestAlbum,
        albumArtist: album.albumArtist || bestAlbum.artists?.[0]?.name || metadata.artist || metadata.albumartist || '',
        releaseDate: album.releaseDate || bestAlbum.releaseDate || metadata.date || '',
        genres: album.genres || [],
        artwork: bestAlbum.artwork || tracks[0]?.artwork || '',
        tracks,
      };
    }

    const albumArtist = bestAlbum.artists?.[0]?.name || metadata.artist || metadata.albumartist || '';
    const releaseDate = bestAlbum.releaseDate || metadata.date || '';
    return {
      album: bestAlbum,
      albumArtist,
      releaseDate,
      genres: await MusicBrainz.getAlbumGenres(bestAlbum.title, albumArtist, releaseDate),
      artwork: bestAlbum.artwork || tracks[0]?.artwork || '',
      tracks,
    };
  }

  private buildMetadata(trackInfo: ResolvedTrackMetadata, current: FileMetadata): Record<string, string> {
    const { track, albumArtist, releaseDate, genres, artwork } = trackInfo;
    const version = track.version && track.version.toString().trim() !== '' ? ` (${track.version.toString().trim()})` : '';

    const next: Record<string, string> = {
      title: `${track.title}${version}`,
      album: track.album?.title || '',
      artist: track.artist?.name || albumArtist || '',
      date: releaseDate,
      albumArtist,
      genre: genres.join(', '),
      isrc: track.isrc || '',
      copyright: track.copyright || '',
      discNumber: track.volumeNumber?.toString() || '',
      duration: track.duration?.toString() || '',
      popularity: track.popularity ? track.popularity.toString() : '',
      bpm: track.bpm ? track.bpm.toString() : '',
      key: track.key || '',
      keyScale: track.keyScale || '',
      explicit: track.explicit?.toString() || '',
      track: track.trackNumber?.toString() || '',
      appVersion: Version.APP_VERSION,
      source: sourceLabel(track.source),
      artwork,
    };

    // ffmpeg keeps tags that aren't mentioned and deletes empty ones, so leave out what is
    // unknown. Only the meaningless zeros of older versions are cleared.
    return Object.fromEntries(Object.entries(next).filter(([key, value]) =>
      value !== '' || (['bpm', 'popularity'].includes(key) && current[key] === '0')
    ));
  }

  private buildMetadataFromAlbum(track: ITrack, album: ResolvedAlbumMetadata): ResolvedTrackMetadata {
    return {
      track,
      albumArtist: album.albumArtist || track.artist?.name || '',
      releaseDate: album.releaseDate || track.releaseDate || '',
      genres: album.genres,
      artwork: album.artwork || track.artwork || '',
    };
  }

  private async buildMetadataFromSearch(track: ITrack): Promise<ResolvedTrackMetadata> {
    if (track.source === 'tidal' && track.album?.id) {
      throw new Error('Tidal track metadata should be built from album context');
    }

    const details = track.source === 'netease' ? await Netease.getAlbumDetails(track.album.id) : null;
    const albumArtist = details?.albumArtist || track.albumArtist || track.artist?.name || '';
    const releaseDate = details?.releaseDate || track.releaseDate || '';
    return {
      track: { ...track, copyright: track.copyright || details?.copyright || '' },
      albumArtist,
      releaseDate,
      genres: await MusicBrainz.getAlbumGenres(track.album?.title || '', albumArtist, releaseDate),
      artwork: track.artwork || '',
    };
  }

  private async rewriteFile(filePath: string, metadata: Record<string, string>, coverUrl: string): Promise<void> {
    const ext = path.extname(filePath) || '.flac';
    const stagingInput = tmp.fileSync({ postfix: ext });
    fs.copyFileSync(filePath, stagingInput.name);

    const stagedOutput = await PegTheFile(stagingInput.name, metadata, coverUrl);
    fs.copyFileSync(stagedOutput, filePath);
    fs.rmSync(stagedOutput);
  }

  public async refreshFile(filePath: string, dryRun = false): Promise<boolean> {
    const metadata = await this.extractMetadata(filePath);
    const resolvedAlbum = await this.resolveAlbumMetadata(metadata);
    let resolved: ResolvedTrackMetadata | null = null;

    if (resolvedAlbum) {
      const selected = this.selectTrackFromAlbum(metadata, resolvedAlbum.tracks);
      if (selected) {
        resolved = this.buildMetadataFromAlbum(selected.track, resolvedAlbum);
      }
    }

    if (!resolved) {
      const track = await this.resolveTrackBySearch(metadata);
      if (track) {
        resolved = await this.buildMetadataFromSearch(track);
      }
    }

    if (!resolved) {
      logger.warn(`[MetadataRefresh] Could not resolve metadata for ${path.basename(filePath)}`);
      return false;
    }

    const nextMetadata = this.buildMetadata(resolved, metadata);

    if (dryRun) {
      logger.info(`[MetadataRefresh] Dry run: would refresh ${path.basename(filePath)} -> ${resolved.track.artist?.name} / ${resolved.track.album?.title} / ${resolved.track.title}`);
      return true;
    }

    await this.rewriteFile(filePath, nextMetadata, resolved.artwork);
    logger.info(`[MetadataRefresh] Refreshed ${path.basename(filePath)}`);
    return true;
  }

  public async refreshDirectory(dirPath: string, dryRun = false): Promise<RefreshedFileStats> {
    if (!fs.existsSync(dirPath)) {
      throw new Error(`Directory not found: ${dirPath}`);
    }

    const files = await this.scanAudioFiles(dirPath);
    const filesByDirectory = new Map<string, string[]>();

    for (const filePath of files) {
      const albumDir = path.dirname(filePath);
      const group = filesByDirectory.get(albumDir) || [];
      group.push(filePath);
      filesByDirectory.set(albumDir, group);
    }

    const stats: RefreshedFileStats = {
      scanned: files.length,
      refreshed: 0,
      skipped: 0,
      failed: 0,
    };

    for (const fileGroup of filesByDirectory.values()) {
      const metadataList = await Promise.all(fileGroup.map(async filePath => ({
        filePath,
        metadata: await this.extractMetadata(filePath),
      })));

      const representative = metadataList
        .map(item => item.metadata)
        .sort((a, b) => {
          const aScore = Number(Boolean(a.album)) + Number(Boolean(a.artist || a.albumartist)) + Number(Boolean(a.title)) + Number(Boolean(a.track));
          const bScore = Number(Boolean(b.album)) + Number(Boolean(b.artist || b.albumartist)) + Number(Boolean(b.title)) + Number(Boolean(b.track));
          return bScore - aScore;
        })[0] || metadataList[0]?.metadata;

      const albumContext = representative ? await this.resolveAlbumMetadata(representative) : null;

      for (const { filePath, metadata } of metadataList) {
        try {
          let resolved: ResolvedTrackMetadata | null = null;

          if (albumContext) {
            const selected = this.selectTrackFromAlbum(metadata, albumContext.tracks);
            if (selected) {
              resolved = this.buildMetadataFromAlbum(selected.track, albumContext);
            }
          }

          if (!resolved) {
            const track = await this.resolveTrackBySearch(metadata);
            if (track) {
              resolved = await this.buildMetadataFromSearch(track);
            }
          }

          if (!resolved) {
            stats.skipped += 1;
            logger.warn(`[MetadataRefresh] Could not resolve metadata for ${path.basename(filePath)}`);
            continue;
          }

          const nextMetadata = this.buildMetadata(resolved, metadata);

          if (dryRun) {
            logger.info(`[MetadataRefresh] Dry run: would refresh ${path.basename(filePath)} -> ${resolved.track.artist?.name} / ${resolved.track.album?.title} / ${resolved.track.title}`);
            stats.refreshed += 1;
            continue;
          }

          await this.rewriteFile(filePath, nextMetadata, resolved.artwork);
          stats.refreshed += 1;
          logger.info(`[MetadataRefresh] Refreshed ${path.basename(filePath)}`);
        } catch (error) {
          stats.failed += 1;
          logger.error({ err: error }, `[MetadataRefresh] Failed to refresh ${filePath}`);
        }
      }
    }

    return stats;
  }
}

declare global {
  var metadataRefreshService: MetadataRefreshService;
}

if (!global.metadataRefreshService) {
  global.metadataRefreshService = new MetadataRefreshService();
}

export default global.metadataRefreshService;
export { MetadataRefreshService };