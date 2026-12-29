import musicRepository from './music.repository';
import { matchingTracks, normArtist, normTitle, NOISE } from './discovery';
import { FoundSong, ImportResult, ImportSong } from '@/app/interfaces/import.interface';
import { ITrack } from '@/app/interfaces/track.interface';
import { MusicSource } from '@/app/interfaces/source.interface';

// Finds the songs of an imported playlist on the configured sources.

// arcod allows 13 searches a minute
const REQUEST_GAP_MS: Partial<Record<MusicSource, number>> = { qobuz: 5000 };
const MAX_CACHED = 5000;

const isSameAlbum = (a: string, b: string) => !!a && !!b && normTitle(a) === normTitle(b);
const isSameIsrc = (track: ITrack, song: ImportSong) => !!song.isrc && track.isrc?.toUpperCase() === song.isrc.toUpperCase();

// "Song (feat. X)" and "Song - Remastered 2011" are found more easily as "Song".
function searchTitle(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+(.*)$/, (all, rest: string) => (NOISE.test(rest) ? '' : all))
    .trim() || title;
}

// The song's own album counts most, then the exact recording, then the length.
function best(results: ITrack[], song: ImportSong): ITrack | undefined {
  const candidates = new Set([
    ...results.filter(t => isSameIsrc(t, song)),
    ...matchingTracks(results, song.title, song.artists),
  ]);

  /*
   * Same album scores 4 points
   * Same ISRC scores 2 points, because that means its the exact same recording
   * Length is around same duration scores 1 point (give or take 3 seconds)
   */
  const score = (t: ITrack) =>
    (isSameAlbum(t.album?.title, song.album) ? 4 : 0) +
    (isSameIsrc(t, song) ? 2 : 0) +
    (song.durationMs && Math.abs(t.duration - song.durationMs / 1000) <= 3 ? 1 : 0);
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

function remember<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}

class Importer {
  // Memory only: a restart clears them.
  private found = new Map<string, FoundSong>();
  private albums = new Map<string, ITrack[]>();
  // Albums that songs were found on, whose tracks haven't been fetched yet.
  private albumIds = new Map<string, string>();
  private nextRequest = new Map<MusicSource, number>();

  private async paced<T>(source: MusicSource, request: () => Promise<T>): Promise<T> {
    const at = Math.max(Date.now(), this.nextRequest.get(source) ?? 0);
    this.nextRequest.set(source, at + (REQUEST_GAP_MS[source] ?? 0));
    if (at > Date.now()) await new Promise(resolve => setTimeout(resolve, at - Date.now()));
    return request();
  }

  private albumKey(song: ImportSong, source: MusicSource): string {
    return `${source}|${normArtist(song.albumArtist || song.artists[0])}|${normTitle(song.album)}`;
  }

  // Tracks of the song's album, or none if the source doesn't have it.
  private async albumTracks(song: ImportSong, source: MusicSource): Promise<ITrack[]> {
    const key = this.albumKey(song, source);
    const cached = this.albums.get(key);
    if (cached) return cached;

    const artist = song.albumArtist || song.artists[0];
    const artists = new Set([artist, ...song.artists].map(normArtist));
    const albums = await this.paced(source, () => musicRepository.matchAlbum(`${artist} ${song.album}`, source));
    const album = albums.find(a => isSameAlbum(a.title, song.album) && a.artists?.some(ar => artists.has(normArtist(ar.name ?? ''))));
    const tracks = album ? await this.paced(source, () => musicRepository.searchAlbumTracks(String(album.id), source)) : [];
    remember(this.albums, key, tracks);
    return tracks;
  }

  // Tracks of an album that an earlier song was on. Fetched for the second song, so an album
  // with only one song in the playlist costs nothing extra.
  private async knownAlbumTracks(song: ImportSong, source: MusicSource): Promise<ITrack[]> {
    const key = this.albumKey(song, source);
    const id = this.albumIds.get(key);
    if (id && !this.albums.has(key)) {
      this.albumIds.delete(key);
      try {
        remember(this.albums, key, await this.paced(source, () => musicRepository.searchAlbumTracks(id, source)));
      } catch (err) {
        logger.warn(`[Importer] Could not fetch album ${song.album}, searching per song: ${(err as Error).message}`);
      }
    }
    return this.albums.get(key) ?? [];
  }

  private async findOn(source: MusicSource, song: ImportSong): Promise<FoundSong | null> {
    const toFound = (track: ITrack, sameAlbum: boolean): FoundSong => ({ status: 'found', track, sameAlbum });

    const known = song.album ? best(await this.knownAlbumTracks(song, source), song) : undefined;
    if (known) return toFound(known, true);

    const query = `${song.artists[0]} ${searchTitle(song.title)}`;
    const track = best(await this.paced(source, () => musicRepository.matchTrack(query, source)), song);
    if (!song.album) return track ? toFound(track, false) : null;
    if (track && isSameAlbum(track.album?.title, song.album)) {
      if (track.album.id) remember(this.albumIds, this.albumKey(song, source), String(track.album.id));
      return toFound(track, true);
    }

    // The search missed the album version, so look in the album itself.
    try {
      const fromAlbum = best(await this.albumTracks(song, source), song);
      if (fromAlbum) return toFound(fromAlbum, true);
    } catch (err) {
      if (!track) throw err;
      logger.warn(`[Importer] Album lookup failed for ${song.title}: ${(err as Error).message}`);
    }
    return track ? toFound(track, false) : null;
  }

  private async matchOne(song: ImportSong): Promise<ImportResult> {
    const key = JSON.stringify([song.title, song.artists, song.album, song.isrc]);
    const cached = this.found.get(key);
    if (cached) return cached;

    let fallback: FoundSong | null = null;
    let failed = false;
    for (const source of musicRepository.sources) {
      try {
        const result = await this.findOn(source, song);
        if (result?.sameAlbum) {
          remember(this.found, key, result);
          return result;
        }
        fallback ??= result;
      } catch (err) {
        failed = true;
        logger.warn(`[Importer] ${source} failed for ${song.title}: ${(err as Error).message}`);
      }
    }
    // Don't remember a fallback when the source that failed might have the album.
    if (fallback && !failed) remember(this.found, key, fallback);
    return fallback ?? { status: failed ? 'failed' : 'missing' };
  }

  async match(songs: ImportSong[]): Promise<ImportResult[]> {
    const results: ImportResult[] = [];
    for (const song of songs) results.push(await this.matchOne(song));
    return results;
  }
}

declare global {
  var importer: Importer;
}

if (!global.importer) {
  global.importer = new Importer();
}

export default global.importer;