import fs from 'fs';
import tmp from 'tmp';
import axios, { AxiosError } from "axios";
import path from 'path';
import Tidal from "./tidal"
import MusicBrainz from './musicbrainz';
import Netease from './netease';
import Lucida from './lucida';
import { broadcast, Topic } from '@/lib/broadcast';
import { PegTheFile } from './pegger';
import { DownloadTrackSource } from './hifi'
import musicRepository from './music.repository'
import logger from './logger';
import Config from './config';
import JsonFile from './jsonFile';
import RateLimitError from './rateLimitError';
import NoLosslessError from './noLosslessError';
import Version from './version';
import wanted from './wanted';
import { MusicSource, sourceLabel } from '@/app/interfaces/source.interface';
import { ITrack } from '@/app/interfaces/track.interface';
import { IAlbum } from '@/app/interfaces/album.interface';
import { IWantedTrack } from '@/app/interfaces/wanted.interface';
import { ImportSong } from '@/app/interfaces/import.interface';
import { matchingTracks, normArtist, normTitle, VARIANT } from './discovery';
import { addMetadata } from './scripts/media-commands';

const COMPILATION = /^(various artists|original (motion picture )?soundtrack)$/i;
const AUDIO_EXTENSIONS = ['.flac', '.mp4', '.m4a', '.mp3', '.opus'];

type Upgrade = { from: ITrack; file: string };
type AlbumInfo = { albumArtist: string; releaseDate: string; genres: string[]; copyright?: string };

class Downloader {
  // Lucida spends most of each track preparing it, so a few run at once. The regular sources
  // still go one at a time (see onPrimary); only the Lucida fallback overlaps.
  private static readonly LUCIDA_CONCURRENCY = 3;
  private static readonly WANTED_CHECK_MS = 5 * 60 * 1000;
  private static readonly MAX_DURATION_DIFFERENCE = 2;
  private queue: ITrack[] = [];
  private queueFile = new JsonFile<ITrack>('queue.json');
  private active: Set<ITrack> = new Set();
  private pausedUntil: Map<MusicSource, number> = new Map();
  private workers = 0;
  private isUpgrading = false;
  private primaryTurn: Promise<unknown> = Promise.resolve();
  private cleanedAlbumDirs: Map<string, number> = new Map();
  public GetQueue = (): ITrack[] => this.queue.map(track => {
    const retryAt = this.pausedUntil.get(this.sourceOf(track));
    return retryAt ? { ...track, retryAt } : track;
  });

  private sourceOf(track: ITrack): MusicSource { return track.source ?? 'tidal'; }

  private async isArtistAlbumDownloaded(artistName: string, albumTitle: string, minimumTracks = 1): Promise<boolean> {
    if (!artistName || !albumTitle) return false;
    try {
      const sanitizedArtist = this.sanitizeFilename(artistName);
      const sanitizedAlbum = this.sanitizeFilename(albumTitle);
      const albumDir = path.join(Config.MUSIC_DIRECTORY, sanitizedArtist, sanitizedAlbum);

      if (!fs.existsSync(albumDir)) {
        return false;
      }

      const files = fs.readdirSync(albumDir);
      return files.filter(file => file.endsWith('.flac') || file.endsWith('.mp4') || file.endsWith('.mp3')).length >= minimumTracks;
    } catch (err) {
      logger.error({ err }, '[isArtistAlbumDownloaded] Error checking if album is downloaded');
      return false;
    }
  }

  public async IsAlbumDownloaded(album: IAlbum): Promise<boolean> {
    const isDownloaded = await this.isArtistAlbumDownloaded(album.artists[0].name, album.title);
    return isDownloaded || this.isSingleOnAlbum(album);
  }

  public async IsAlbumComplete(album: IAlbum): Promise<boolean> {
    const isComplete = await this.isArtistAlbumDownloaded(album.artists[0].name, album.title, album.numberOfTracks || 1);
    return isComplete || this.isSingleOnAlbum(album);
  }

  private isSingleOnAlbum(single: IAlbum): boolean {
    const artist = single.artists[0].name;
    if (single.numberOfTracks !== 1 || !artist) return false;

    const artistDir = path.join(Config.MUSIC_DIRECTORY, this.sanitizeFilename(artist));
    if (!fs.existsSync(artistDir)) return false;

    const title = single.version ? `${single.title} (${single.version})` : single.title;
    for (const album of this.subfolders(artistDir)) {
      if (VARIANT.test(album) !== VARIANT.test(title)) continue;

      const files = fs.readdirSync(path.join(artistDir, album));
      if (files.some(file => this.isSameSong(file, title))) return true;
    }
    return false;
  }

  public async IsTrackDownloaded(track: ITrack): Promise<boolean> {
    return await this.isArtistAlbumDownloaded(track.artist.name, track.album.title);
  }

  // Looks for the song's own file, where IsTrackDownloaded accepts any file of the album.
  public IsTrackFileDownloaded(track: ITrack, albumArtist?: string): boolean {
    const stem = this.fileStem(track);
    const album = this.sanitizeFilename(track.album.title || track.title);
    // The folder is named after the album artist, which search results don't always carry.
    const artists = new Set([track.albumArtist, albumArtist, track.artist.name].filter((a): a is string => !!a));
    return [...artists].some(artist => {
      const albumDir = path.join(Config.MUSIC_DIRECTORY, this.sanitizeFilename(artist), album);
      if (!fs.existsSync(albumDir)) return false;
      return fs.readdirSync(albumDir).some(file => ['.flac', '.mp4', '.mp3'].some(ext => file === `${stem}${ext}`));
    });
  }

  public async IsSongInLibrary(song: ImportSong): Promise<boolean> {
    const artists = song.artists.map(normArtist);

    for (const folder of this.subfolders(Config.MUSIC_DIRECTORY)) {
      const isCompilation = COMPILATION.test(folder);
      if (!isCompilation && !artists.includes(normArtist(folder))) continue;

      const artistDir = path.join(Config.MUSIC_DIRECTORY, folder);
      for (const album of this.subfolders(artistDir)) {
        // Live albums often don't say "live" in the song titles.
        const sameAlbum = normTitle(album) === normTitle(song.album);
        const sameKind = VARIANT.test(album) === VARIANT.test(song.album);
        if (!sameAlbum && !sameKind) continue;

        const albumDir = path.join(artistDir, album);
        for (const file of fs.readdirSync(albumDir)) {
          if (!this.isSameSong(file, song.title)) continue;
          if (!isCompilation) return true;
          if (await this.isFileByArtist(path.join(albumDir, file), artists)) return true;
        }
      }
    }
    return false;
  }

  private isSameSong(file: string, title: string): boolean {
    const { name, ext } = path.parse(file);
    if (!AUDIO_EXTENSIONS.includes(ext)) return false;

    const fileTitle = this.removeTrackNumber(name);
    if (VARIANT.test(fileTitle) !== VARIANT.test(title)) return false;
    return normTitle(fileTitle) === normTitle(title);
  }

  private async isFileByArtist(filePath: string, artists: string[]): Promise<boolean> {
    try {
      const metadata = await addMetadata(filePath);
      const artist = metadata.artist || '';
      const names = [artist, ...artist.split(/[,;&]/)];
      return names.some(name => artists.includes(normArtist(name.trim())));
    } catch (err) {
      logger.error({ err }, `Error reading artist of ${filePath}`);
      return false;
    }
  }

  private subfolders(dir: string): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
  }

  private removeTrackNumber(name: string): string {
    const separator = Config.TRACK_TITLE_SEPARATOR;
    const end = name.indexOf(separator);
    if (end === -1) return name;

    const trackNumber = name.slice(0, end).replace(Config.TRACK_DISC_SEPARATOR, '');
    if (!/^\d+$/.test(trackNumber)) return name;
    return name.slice(end + separator.length);
  }

  private versionSuffix(track: ITrack): string {
    const version = track.version?.toString().trim();
    return version ? ` (${version})` : '';
  }

  // File name without extension.
  private fileStem(track: ITrack): string {
    const volStr = this.formatTrackNumber(track.volumeNumber);
    const trackStr = this.formatTrackNumber(track.trackNumber);

    let prefix = '';
    if (volStr && trackStr) prefix = `${volStr}${Config.TRACK_DISC_SEPARATOR}${trackStr}`;
    else if (trackStr) prefix = `${trackStr}`;
    else if (volStr) prefix = `${volStr}`;

    const titleJoin = prefix ? Config.TRACK_TITLE_SEPARATOR : '';
    return `${prefix}${titleJoin}${this.sanitizeFilename(track.title)}${this.versionSuffix(track)}`;
  }

  private formatTrackNumber(value?: number | string) {
    if (!value) return '';
    const s = value.toString().trim();
    if (s === '') return '';
    return s.padStart(Config.TRACK_PAD_LENGTH, '0');
  }

  public start() {
    setInterval(() => {
      this.probeWanted();
      this.upgradeNextLossy().catch(err => logger.error({ err }, 'Upgrade error'));
    }, Downloader.WANTED_CHECK_MS);
    const saved = this.queueFile.read();
    if (saved.length === 0) return;
    logger.info(`[Downloader] Resuming ${saved.length} queued tracks`);
    this.AddToQueue(saved);
  }

  private isQueued(track: ITrack): boolean {
    return this.queue.some(q => wanted.key(q) === wanted.key(track));
  }

  public GetWanted = (): IWantedTrack[] => {
    return wanted.list().filter(item => !this.isQueued(item.track));
  }

  // Only try one track per source, because the source could still be down
  private probeWanted() {
    const probes = new Map<MusicSource, IWantedTrack>();
    for (const item of wanted.due()) {
      const source = this.sourceOf(item.track);
      const isBusy = this.queue.some(q => this.sourceOf(q) === source);
      if (isBusy || probes.has(source)) continue;
      probes.set(source, item);
    }
    this.queueWanted([...probes.values()]);
  }

  public RetryWanted() {
    this.queueWanted(wanted.list().filter(item => !item.lossyFile));
    wanted.retryLossy();
  }

  // One per check, because searches are rate limited
  private async upgradeNextLossy() {
    const item = wanted.dueLossy()[0];
    if (!item || this.isUpgrading) return;

    this.isUpgrading = true;
    try {
      await this.upgradeLossy(item, item.lossyFile!);
    } finally {
      this.isUpgrading = false;
    }
  }

  private async upgradeLossy(item: IWantedTrack, file: string) {
    const key = wanted.key(item.track);
    const flacFile = file.replace(/\.mp3$/, '.flac');
    if (fs.existsSync(flacFile)) {
      fs.rmSync(file, { force: true });
      wanted.remove(key);
      return;
    }
    if (!fs.existsSync(file)) {
      wanted.postponeLossy(item, `${file} is gone`, 7);
      return;
    }

    const { tracks, sourceFailed } = await this.findLossless(item.track);
    let error = 'No FLAC found yet';
    let days = 7;
    if (sourceFailed) {
      error = 'Not every source could be searched';
      days = 1;
    }

    for (const from of tracks) {
      try {
        await this.downloadTrack({ ...item.track, keepExisting: true }, { from, file });
        logger.info(`[Downloader] Replaced the MP3 of ${item.track.title} with a FLAC from ${sourceLabel(from.source)}`);
        wanted.remove(key);
        this.queueChanged();
        return;
      } catch (err) {
        error = (err as Error)?.message ?? String(err);
        days = 1;
        logger.error({ err }, `Error upgrading track ${item.track.title}`);
      }
    }
    wanted.postponeLossy(item, error, days);
  }

  private async findLossless(track: ITrack): Promise<{ tracks: ITrack[]; sourceFailed: boolean }> {
    const artist = track.artist.name;
    const tracks: ITrack[] = [];
    let sourceFailed = false;

    for (const source of musicRepository.sources) {
      try {
        const results = await musicRepository.matchTrack(`${artist} ${track.title}`, source);
        const sameSongs = matchingTracks(results, track.title, [artist]);
        const match = sameSongs.find(song => this.isLosslessVersion(song, track));
        if (match) tracks.push({ ...match, source });
      } catch (err) {
        sourceFailed = true;
        logger.warn(`[Downloader] Could not search ${sourceLabel(source)} for a FLAC: ${(err as Error).message}`);
      }
    }
    return { tracks, sourceFailed };
  }

  private isLosslessVersion(result: ITrack, track: ITrack): boolean {
    if (['LOW', 'HIGH'].includes(result.audioQuality)) return false;

    const sameKind = VARIANT.test(result.album.title) === VARIANT.test(track.album.title);
    const difference = Math.abs(result.duration - track.duration);
    return sameKind && difference <= Downloader.MAX_DURATION_DIFFERENCE;
  }

  private queueWanted(items: IWantedTrack[]) {
    const tracks: ITrack[] = [];
    for (const { track } of items) {
      if (this.isQueued(track)) continue;
      if (this.IsTrackFileDownloaded(track)) {
        wanted.remove(wanted.key(track));
        continue;
      }
      tracks.push({ ...track, keepExisting: true });
    }
    if (tracks.length > 0) this.AddToQueue(tracks);
  }

  private queueChanged() {
    this.queueFile.write(this.queue);
    broadcast(JSON.stringify(this.GetQueue()), Topic.queue);
  }

  public AddToQueue(tracks: ITrack[]) {
    this.queue.push(...tracks);
    this.queueChanged();
    this.download();
  }

  // Returns error message if exists
  public RemoveFromQueue(trackId: string): string | null {
    logger.info(`Removing track with id ${trackId}`)
    const index = this.queue.findIndex(q => q.id.toString() === trackId.toString());
    if (index === -1) return `Queue does not contain track with id: ${trackId}.`;
    if (this.active.has(this.queue[index])) return `Track with id ${trackId} is currently being processed.`;
    const [removed] = this.queue.splice(index, 1);
    wanted.remove(wanted.key(removed));
    this.queueChanged();
    return null
  }

  private download() {
    while (this.workers < Downloader.LUCIDA_CONCURRENCY && this.nextTrack()) {
      this.workers++;
      this.worker()
        .catch(err => logger.error({ err }, "Queue processing error"))
        .finally(() => this.workers--);
    }
  }

  private nextTrack(): ITrack | undefined {
    return this.queue.find(track => !this.active.has(track) && !this.pausedUntil.has(this.sourceOf(track)));
  }

  private async worker() {
    for (let track = this.nextTrack(); track; track = this.nextTrack()) {
      this.active.add(track);
      let sourceWorksAgain = false;
      try {
        const file = await this.downloadTrack(track);
        sourceWorksAgain = wanted.remove(wanted.key(track));
        if (file.endsWith('.mp3')) wanted.addLossy(track, file);
      } catch (err) {
        if (err instanceof RateLimitError) {
          this.active.delete(track);
          continue;
        }
        logger.error({ err }, `Error downloading track ${track.title}`);
        const canRetry = !(err instanceof NoLosslessError);
        wanted.add(track, (err as Error)?.message ?? String(err), canRetry);
      }
      this.active.delete(track);
      this.queue.splice(this.queue.indexOf(track), 1);
      this.queueChanged();
      if (sourceWorksAgain) {
        const source = this.sourceOf(track);
        this.queueWanted(wanted.due().filter(item => this.sourceOf(item.track) === source));
      }
    }
  }

  private pause(source: MusicSource, until: number) {
    if (this.pausedUntil.has(source)) return;
    logger.warn(`[Downloader] ${sourceLabel(source)} is rate limited, continuing at ${new Date(until).toLocaleTimeString()}`);
    this.pausedUntil.set(source, until);
    this.queueChanged();
    setTimeout(() => {
      this.pausedUntil.delete(source);
      this.queueChanged();
      this.download();
    }, Math.max(0, until - Date.now()) + 1000);
  }

  // Runs fn once every earlier call has settled, so the regular sources see one download at a time.
  private onPrimary<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.primaryTurn.then(fn);
    this.primaryTurn = run.catch(() => undefined);
    return run;
  }


  // For sources whose tracks already carry their album details.
  private async albumFromTrack(track: ITrack): Promise<AlbumInfo> {
    const details = track.source === 'netease' ? await Netease.getAlbumDetails(track.album.id) : null;
    const albumArtist = details?.albumArtist || track.albumArtist || track.artist.name;
    const releaseDate = details?.releaseDate || track.releaseDate || '';
    const genres = await MusicBrainz.getAlbumGenres(track.album.title, albumArtist, releaseDate);
    return { albumArtist, releaseDate, genres, copyright: details?.copyright };
  }

  // An upgrade replaces a file with audio from another track, but keeps the tags
  private async downloadTrack(track: ITrack, upgrade?: Upgrade): Promise<string> {
    let tmpFile: tmp.FileResult | null = null;

    try {
      logger.info(`Downloading track: ${track.title}`);
      const tidalAlbum: Promise<AlbumInfo> = track.source === 'qobuz' || track.source === 'netease'
        ? this.albumFromTrack(track)
        : Tidal.getAlbum(track.album.id.toString()).catch(err => {
          logger.error({ err }, `[Downloader] Failed to fetch Tidal album metadata for genre tagging, continuing without genres`);
          return { albumArtist: track.artist.name, releaseDate: track.releaseDate || '', genres: [] as string[] };
        });

      const { payload, extension } = upgrade ? await this.fetchLossless(upgrade.from) : await this.fetchTrack(track);

      tmpFile = tmp.fileSync({ postfix: extension });
      const filePath = tmpFile.name;

      fs.writeFileSync(filePath, payload);

      const tidalAlbumResult = await tidalAlbum;

      let stem = this.fileStem(track);
      let albumDir = path.join(
        Config.MUSIC_DIRECTORY,
        this.sanitizeFilename(tidalAlbumResult.albumArtist),
        this.sanitizeFilename(track.album.title || track.title)
      );
      if (upgrade) {
        stem = path.parse(upgrade.file).name;
        albumDir = path.dirname(upgrade.file);
      }
      const fileName = `${stem}${extension}`;

      /**
       * If configured, remove existing files in the target album directory.
       * Keep a timestamped cache so we only re-clean if the last clean
       * was older than `CLEAN_EXISTING_DOWNLOADS_TTL_MS` (default 1 hour).
       */
      if (Config.CLEAN_EXISTING_DOWNLOADS && !track.keepExisting) {
        this.removeExistingAlbum(albumDir);
        this.keepExistingFor(track);
      }

      fs.mkdirSync(albumDir, { recursive: true });

      const tempFile = await PegTheFile(filePath, {
        title: track.title + this.versionSuffix(track),
        album: track.album.title || "",
        artist: track.artist.name,
        date: tidalAlbumResult.releaseDate,
        albumArtist: tidalAlbumResult.albumArtist,
        genre: tidalAlbumResult.genres.join(', '),
        isrc: track.isrc || "",
        copyright: track.copyright || tidalAlbumResult.copyright || "",
        discNumber: track.volumeNumber?.toString() || "",
        duration: track.duration?.toString() || "",
        popularity: track.popularity ? track.popularity.toString() : "",
        bpm: track.bpm ? track.bpm.toString() : "",
        key: track.key,
        keyScale: track.keyScale || "",
        explicit: track.explicit?.toString() || "",
        track: track.trackNumber?.toString() || "",
        appVersion: Version.APP_VERSION,
        source: sourceLabel(track.source)
      }, track.artwork);

      // Move file to correct destination
      const finalPath = path.join(albumDir, fileName);
      logger.debug("Copying file to : " + finalPath);
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });
      fs.copyFileSync(tempFile, finalPath);
      logger.debug("Removing file: " + tempFile);
      fs.rmSync(tempFile);

      if (extension === '.flac') fs.rmSync(path.join(albumDir, `${stem}.mp3`), { force: true });

      logger.info(`Completed track: ${track.title}`);
      return finalPath;
    } catch (e) {
      if (e instanceof AxiosError) {
        // Don't log the raw axios response: it holds circular req/res refs that crash the JSON logger.
        logger.error(`Download request failed: ${e.response?.status ?? e.code} ${JSON.stringify(e.response?.data) ?? ''}`)
      }
      // Clean up tmp file on error if it exists
      if (tmpFile) {
        try {
          tmpFile.removeCallback();
        } catch {
          // Ignore cleanup errors
        }
      }
      throw (e);
    } finally {
      if (tmpFile) {
        try {
          tmpFile.removeCallback();
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }

  private fetchFromOwnSource(track: ITrack): Promise<{ payload: Buffer; extension: string }> {
    return this.onPrimary(async () => {
      const pausedUntil = this.pausedUntil.get(this.sourceOf(track));
      if (pausedUntil) throw new RateLimitError('Source is paused', pausedUntil);
      try {
        return await this.fetchSource(await musicRepository.downloadTrack(track.id.toString(), track.source), sourceLabel(track.source));
      } catch (e) {
        if (e instanceof RateLimitError) this.pause(this.sourceOf(track), e.retryAt);
        throw e;
      }
    });
  }

  private async fetchLossless(track: ITrack): Promise<{ payload: Buffer; extension: string }> {
    const result = await this.fetchFromOwnSource(track);
    if (result.extension !== '.flac') throw new Error(`${sourceLabel(track.source)} has no FLAC of ${track.title}`);
    return result;
  }

  private async fetchTrack(track: ITrack): Promise<{ payload: Buffer; extension: string }> {
    try {
      return await this.fetchFromOwnSource(track);
    } catch (e) {
      // Don't use lucida here, it could return a different version of the track
      if (e instanceof RateLimitError) throw e;
      // Try lucida api as a last resort (cause amazon search is a bit unreliable).
      // A source can hand out a url that then fails to fetch, so this covers the fetch too.
      if (!Config.LUCIDA_API_URL) throw e;
      logger.warn(`[Downloader] Could not download ${track.title}, falling back to Lucida: ${(e as Error)?.message ?? e}`);
    }

    const url = await new Lucida().getDownloadUrl(track.artist.name, track.title);
    // No extension: Lucida serves whatever the upstream store has, so the content-type decides.
    // Lucida sends nothing until it has prepared the track, which alone can take minutes.
    return this.fetchSource({ type: 'direct', url, timeoutMs: 10 * 60 * 1000 }, 'Lucida');
  }

  private async fetchSource(downloadSource: DownloadTrackSource, sourceName: string): Promise<{ payload: Buffer; extension: string }> {
    const urls = downloadSource.type === 'dash' ? [downloadSource.initUrl, ...downloadSource.segmentUrls] : [downloadSource.url];
    const defaultExtension = downloadSource.extension ?? '.flac';
    const fetchHeaders = downloadSource.fetchHeaders ?? {};
    const timeoutMs = downloadSource.type === 'direct' ? downloadSource.timeoutMs : undefined;

    logger.info(`[Downloader] Download source type: ${downloadSource.type}`);
    logger.info(`[Downloader] Fetching URLs: ${urls.length} total`);
    logger.debug(`[Downloader] Fetching URLs: ${urls.join(', ')}`);

    const { payload, contentType } = await this.fetchPayload(urls, fetchHeaders, timeoutMs).catch(err => {
      throw new Error(this.fileServerError(err, sourceName));
    });
    const extension = downloadSource.extension ?? this.resolveExtensionFromContentType(contentType, defaultExtension);
    return { payload, extension };
  }

  private fileServerError(err: unknown, sourceName: string): string {
    const status = err instanceof AxiosError ? err.response?.status : undefined;
    if (!status) return `Could not download from ${sourceName}'s file server: ${(err as Error).message}`;
    if (status >= 500) return `${sourceName}'s file server is down (${status})`;
    return `${sourceName}'s file server refused the download (${status})`;
  }

  private async fetchPayload(urls: string[], fetchHeaders: Record<string, string>, timeoutMs = 60000): Promise<{ payload: Buffer; contentType?: string }> {
    const buffers: Buffer[] = [];
    let contentType: string | undefined;

    for (const url of urls) {
      const response = await axios.get(url, { responseType: 'arraybuffer', timeout: timeoutMs, headers: fetchHeaders });
      if (!contentType) {
        const ct = response.headers['content-type'];
        contentType = typeof ct === 'string' ? ct : undefined;
      }
      buffers.push(Buffer.from(response.data));
    }

    return { payload: Buffer.concat(buffers), contentType };
  }

  // Prevents the rest of the album from deleting these files again after a restart
  private keepExistingFor(track: ITrack) {
    for (const queued of this.queue) {
      if (queued.source === track.source && queued.album?.id === track.album.id) {
        queued.keepExisting = true;
      }
    }
    this.queueFile.write(this.queue);
  }

  private removeExistingAlbum(albumDir: string) {
    const now = Date.now();
    const last = this.cleanedAlbumDirs.get(albumDir);
    const needsCleaning = !last || (now - last) > Config.CLEAN_EXISTING_DOWNLOADS_TTL_MS;

    if (needsCleaning) {
      try {
        if (fs.existsSync(albumDir)) {
          const existing = fs.readdirSync(albumDir);
          if (existing.length > 0) {
            logger.info(`Cleaning existing album directory: ${albumDir}`);
            fs.rmSync(albumDir, { recursive: true, force: true });
          }
        }
      } catch (err) {
        logger.error({ err }, `Failed to clean album directory ${albumDir}`);
      }
      this.cleanedAlbumDirs.set(albumDir, now);
    }
  }

  private sanitizeFilename(name: string): string {
    return name.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim();
  }

  private resolveExtensionFromContentType(contentType?: string, fallback = '.flac'): string {
    if (!contentType) return fallback;
    const lower = contentType.toLowerCase();
    if (lower.includes('audio/mp4') || lower.includes('mp4')) return '.mp4';
    if (lower.includes('audio/mp3') || lower.includes('mpeg')) return '.mp3';
    if (lower.includes('flac')) return '.flac';
    return fallback;
  }
}

declare global {
  var downloader: Downloader;
}

if (!global.downloader) {
  global.downloader = new Downloader();
}

export default global.downloader;
