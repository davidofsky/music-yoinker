import { IAlbum } from '@/app/interfaces/album.interface';
import { ITrack } from '@/app/interfaces/track.interface';
import { IArtist } from '@/app/interfaces/artist.interface';
import { MusicSource } from '@/app/interfaces/source.interface';
import { DownloadTrackSource } from '@/lib/hifi';

export interface IProvider {
  readonly source: MusicSource;
  searchAlbum(query: string): Promise<IAlbum[]>;
  searchArtist(query: string): Promise<IArtist[]>;
  searchTrack(query: string): Promise<ITrack[]>;
  searchAlbumTracks(id: string): Promise<ITrack[]>;
  searchArtistAlbums(id: string): Promise<IAlbum[]>;
  searchArtistSingles(id: string): Promise<IAlbum[]>;
  downloadTrack(id: string): Promise<DownloadTrackSource>;
  // One cheap search, for matching artist + title.
  matchTrack(query: string): Promise<ITrack[]>;
  // The same for artist + album.
  matchAlbum(query: string): Promise<IAlbum[]>;
  // The same for an artist name.
  matchArtist(query: string): Promise<IArtist[]>;
  // Lossy stream for in-browser playback.
  previewTrack(id: string): Promise<DownloadTrackSource>;
}
