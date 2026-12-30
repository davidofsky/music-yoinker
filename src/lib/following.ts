import fs from 'fs';
import path from 'path';
import logger from './logger';
import Config from './config';
import Downloader from './downloader';
import musicRepository from './music.repository';
import { IAlbum } from '@/app/interfaces/album.interface';
import { IFollowedArtist } from '@/app/interfaces/following.interface';
import { MusicSource } from '@/app/interfaces/source.interface';

interface StoredArtist extends IFollowedArtist {
  autoDownloadSince: string | null;
  lastCheckedAt: number;
  releases: IAlbum[];
  attempts: Record<string, number>;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const day = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);

class Following {
  public static readonly NEW_RELEASE_DAYS = 30;
  private static readonly TICK_MS = HOUR_MS;
  private static readonly START_DELAY_MS = 60 * 1000;
  private static readonly ARTIST_DELAY_MS = 15 * 1000;
  private static readonly MAX_SOURCE_FAILURES = 3;
  private static readonly MAX_ATTEMPTS = 3;

  private artists: StoredArtist[] | null = null;
  private started = false;
  private checking = false;

  private get file() { return path.join(Config.DATA_DIRECTORY, 'followed-artists.json'); }

  private load(): StoredArtist[] {
    if (this.artists) return this.artists;
    this.artists = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) as StoredArtist[] : [];
    return this.artists;
  }

  private save(artists: StoredArtist[]) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(artists, null, 2));
    fs.renameSync(`${this.file}.tmp`, this.file);
    this.artists = artists;
  }

  private find(id: string, source: MusicSource) {
    return this.load().find(a => a.id === id && a.source === source);
  }

  public list(): IFollowedArtist[] {
    return this.load()
      .map(({ id, source, name, picture, autoDownload }) => ({ id, source, name, picture, autoDownload }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  public follow({ id, source, name, picture }: Omit<IFollowedArtist, 'autoDownload'>) {
    if (this.find(id, source)) return;
    const artist: StoredArtist = {
      id, source, name, picture,
      autoDownload: false, autoDownloadSince: null, lastCheckedAt: 0, releases: [], attempts: {},
    };
    this.save([...this.load(), artist]);
    this.check(artist).catch(err => logger.warn(`[Following] Could not check ${name}: ${err?.message ?? err}`));
  }

  public unfollow(id: string, source: MusicSource) {
    this.save(this.load().filter(a => a.id !== id || a.source !== source));
  }

  public setAutoDownload(id: string, source: MusicSource, enabled: boolean): boolean {
    const artist = this.find(id, source);
    if (!artist) return false;
    if (artist.autoDownload !== enabled) {
      artist.autoDownload = enabled;
      artist.autoDownloadSince = enabled ? day() : null;
      this.save(this.load());
    }
    return true;
  }

  public newReleases(): IAlbum[] {
    const seen = new Set<string>();
    return this.load()
      .flatMap(a => a.releases)
      .filter(album => this.isNew(album))
      .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
      .filter(album => {
        const key = `${album.source}:${album.id}`;
        return !seen.has(key) && !!seen.add(key);
      });
  }

  private isNew(album: IAlbum): boolean {
    const released = album.releaseDate?.slice(0, 10);
    return !!released && released <= day() && released >= day(Date.now() - Following.NEW_RELEASE_DAYS * DAY_MS);
  }

  private releaseKey(album: IAlbum): string {
    return `${album.type}:${album.title.trim().toLowerCase()}`;
  }

  private async check(artist: StoredArtist) {
    const albums = await musicRepository.searchArtistAlbums(artist.id, artist.source);
    const singles = await musicRepository.searchArtistSingles(artist.id, artist.source);

    // Not every source says what is a single, and Tidal's releases don't carry their source.
    const releases = [
      ...albums.map(a => ({ ...a, type: 'ALBUM', source: artist.source })),
      ...singles.map(a => ({ ...a, type: 'SINGLE', source: artist.source })),
    ];

    // Sources list the same release several times, e.g. once per quality.
    const unique = new Map<string, IAlbum>();
    for (const release of releases) {
      if (!release.artists?.length || !this.isNew(release)) continue;
      const key = this.releaseKey(release);
      if (!unique.has(key)) unique.set(key, release);
    }

    if (this.find(artist.id, artist.source) !== artist) return;

    artist.releases = [...unique.values()];
    artist.lastCheckedAt = Date.now();
    artist.attempts = Object.fromEntries(Object.entries(artist.attempts).filter(([key]) => unique.has(key)));
    this.save(this.load());

    for (const release of artist.releases) await this.autoDownload(artist, release);
  }

  private async autoDownload(artist: StoredArtist, release: IAlbum) {
    if (!artist.autoDownloadSince || release.releaseDate.slice(0, 10) < artist.autoDownloadSince) return;
    // Not for albums they only appear on.
    if (String(release.artists[0].id) !== artist.id) return;

    const key = this.releaseKey(release);
    const attempts = artist.attempts[key] ?? 0;
    if (attempts >= Following.MAX_ATTEMPTS) return;
    if (Downloader.GetQueue().some(t => (t.source ?? 'tidal') === release.source && t.album?.id === release.id)) return;

    if (await Downloader.IsAlbumComplete(release)) {
      // Done for good: when someone deletes it later, it stays deleted.
      artist.attempts[key] = Following.MAX_ATTEMPTS;
      this.save(this.load());
      return;
    }

    try {
      const tracks = await musicRepository.searchAlbumTracks(String(release.id), release.source);
      if (!tracks.length || !artist.autoDownload || this.find(artist.id, artist.source) !== artist) return;
      artist.attempts[key] = attempts + 1;
      this.save(this.load());
      logger.info(`[Following] Downloading new release: ${artist.name} - ${release.title}`);
      Downloader.AddToQueue(tracks.map(t => ({ ...t, source: release.source })));
    } catch (err) {
      logger.warn(`[Following] Could not queue ${artist.name} - ${release.title}: ${(err as Error)?.message ?? err}`);
    }
  }

  private async checkDue() {
    if (this.checking) return;
    this.checking = true;
    try {
      const failures = new Map<MusicSource, number>();
      const due = this.load().filter(a => Date.now() - a.lastCheckedAt >= Config.RELEASE_CHECK_INTERVAL_HOURS * HOUR_MS);

      for (const artist of due) {
        const failed = failures.get(artist.source) ?? 0;
        if (failed >= Following.MAX_SOURCE_FAILURES || this.find(artist.id, artist.source) !== artist) continue;
        try {
          await this.check(artist);
          failures.set(artist.source, 0);
        } catch (err) {
          failures.set(artist.source, failed + 1);
          logger.warn(`[Following] Could not check ${artist.name}: ${(err as Error)?.message ?? err}`);
        }
        await new Promise(resolve => setTimeout(resolve, Following.ARTIST_DELAY_MS));
      }
    } catch (err) {
      logger.error({ err }, '[Following] Release check failed');
    } finally {
      this.checking = false;
    }
  }

  // Ticks more often than artists are checked, so restarts and failed checks don't cost a whole day.
  public start() {
    if (this.started || Config.RELEASE_CHECK_INTERVAL_HOURS <= 0) return;
    this.started = true;
    setTimeout(() => {
      this.checkDue();
      setInterval(() => this.checkDue(), Following.TICK_MS);
    }, Following.START_DELAY_MS);
  }
}

declare global {
  var following: Following;
}

if (!global.following) {
  global.following = new Following();
}

export default global.following;
