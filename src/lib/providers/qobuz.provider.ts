import QobuzDl from '@/lib/qobuzDl';
import { IProvider } from './provider.interface';

export class QobuzProvider implements IProvider {
  readonly source = 'qobuz' as const;
  searchAlbum(query: string) { return QobuzDl.searchAlbum(query); }
  searchArtist(query: string) { return QobuzDl.searchArtist(query); }
  searchTrack(query: string) { return QobuzDl.searchTrack(query); }
  searchAlbumTracks(id: string) { return QobuzDl.searchAlbumTracks(id); }
  searchArtistAlbums(id: string) { return QobuzDl.searchArtistAlbums(id); }
  searchArtistSingles(id: string) { return QobuzDl.searchArtistSingles(id); }
  downloadTrack(id: string) { return QobuzDl.downloadTrack(id); }
  matchTrack(query: string) { return QobuzDl.searchTrack(query, 1); }
  matchAlbum(query: string) { return QobuzDl.searchAlbum(query, 1); }
  matchArtist(query: string) { return QobuzDl.searchArtist(query, 1, true); }
  previewTrack(id: string) { return QobuzDl.downloadTrack(id, '5'); } // MP3 320
}
