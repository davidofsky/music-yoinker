import Netease from '@/lib/netease';
import { IProvider } from './provider.interface';

export class NeteaseProvider implements IProvider {
  readonly source = 'netease' as const;
  searchAlbum(query: string) { return Netease.searchAlbum(query); }
  searchArtist(query: string) { return Netease.searchArtist(query); }
  searchTrack(query: string) { return Netease.searchTrack(query); }
  searchAlbumTracks(id: string) { return Netease.searchAlbumTracks(id); }
  searchArtistAlbums(id: string) { return Netease.searchArtistAlbums(id); }
  searchArtistSingles(id: string) { return Netease.searchArtistSingles(id); }
  downloadTrack(id: string) { return Netease.downloadTrack(id); }
  matchTrack(query: string) { return Netease.searchTrack(query, 10); }
  matchAlbum(query: string) { return Netease.searchAlbum(query); }
  matchArtist(query: string) { return Netease.searchArtist(query); }
  previewTrack(id: string) { return Netease.previewTrack(id); }
}
