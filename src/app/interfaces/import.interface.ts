import { ITrack } from './track.interface';

// A song from an imported playlist.
export interface ImportSong {
  title: string;
  artists: string[];
  album: string;
  albumArtist: string;
  durationMs: number;
  isrc: string;
}

// sameAlbum: the track is from the song's own album, not another release.
export type FoundSong = { status: 'found'; track: ITrack; sameAlbum: boolean };

// "failed" (search error) is not the same as "missing".
// I was a bit confused by this, but this way is better, because typescript understands that status:'found' equals that track exists.
export type ImportResult =
  | FoundSong
  | { status: 'library' }
  | { status: 'missing' }
  | { status: 'failed' };
