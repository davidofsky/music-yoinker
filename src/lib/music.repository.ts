import Config from './config';
import { IProvider } from './providers/provider.interface';
import { TidalProvider } from './providers/tidal.provider';
import { QobuzProvider } from './providers/qobuz.provider';
import { NeteaseProvider } from './providers/netease.provider';
import { IAlbum } from '@/app/interfaces/album.interface';
import { ITrack } from '@/app/interfaces/track.interface';
import { IArtist } from '@/app/interfaces/artist.interface';

class MusicRepository {
  private readonly providers: IProvider[];

  constructor() {
    this.providers = [];
    if (Config.HIFI_SOURCES.length > 0) this.providers.push(new TidalProvider());
    if (Config.QOBUZ_DL_SOURCES.length > 0) this.providers.push(new QobuzProvider());
    if (Config.NETEASE_SOURCES.length > 0) this.providers.push(new NeteaseProvider());
  }

  private async runAll<T>(fn: (p: IProvider) => Promise<T[]>, providers = this.providers): Promise<T[]> {
    const results = await Promise.allSettled(providers.map(fn));
    results.filter(r => r.status === 'rejected').forEach(r => {
      logger.warn({ err: (r as PromiseRejectedResult).reason }, '[MusicRepository] Provider failed');
    });
    // Otherwise it would look like there are no results.
    if (results.length > 0 && results.every(r => r.status === 'rejected')) throw new Error('No source could be reached');
    return results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  }

  private getProvider(source?: string | null): IProvider {
    // Ids only mean something to their own source, so never hand them to another one.
    const provider = source ? this.providers.find(p => p.source === source) : this.providers[0];
    if (!provider) throw new Error(source ? `Music provider '${source}' is not configured` : 'No music providers configured');
    return provider;
  }

  searchAlbum(query: string): Promise<IAlbum[]> { return this.runAll(p => p.searchAlbum(query)); }
  searchArtist(query: string): Promise<IArtist[]> { return this.runAll(p => p.searchArtist(query)); }
  searchTrack(query: string): Promise<ITrack[]> { return this.runAll(p => p.searchTrack(query)); }
  searchAlbumTracks(id: string, source?: string | null): Promise<ITrack[]> { return this.getProvider(source).searchAlbumTracks(id); }
  // No source means the caller doesn't know which provider this artist id belongs to
  // (e.g. the artist page navigates by id only, with no query params) — query every
  // configured provider and merge, same as the id-agnostic search methods above.
  // NetEase is left out: its results always carry a source, and its ids are plain numbers
  // too, so a Tidal id could return an unrelated NetEase artist.
  private get unsourcedProviders(): IProvider[] { return this.providers.filter(p => p.source !== 'netease'); }
  searchArtistAlbums(id: string, source?: string | null): Promise<IAlbum[]> {
    return source ? this.getProvider(source).searchArtistAlbums(id) : this.runAll(p => p.searchArtistAlbums(id), this.unsourcedProviders);
  }
  searchArtistSingles(id: string, source?: string | null): Promise<IAlbum[]> {
    return source ? this.getProvider(source).searchArtistSingles(id) : this.runAll(p => p.searchArtistSingles(id), this.unsourcedProviders);
  }
  downloadTrack(id: string, source?: string | null) { return this.getProvider(source).downloadTrack(id); }
  previewTrack(id: string, source?: string | null) { return this.getProvider(source).previewTrack(id); }
  // Preference order: Tidal first, Qobuz is rate-limited, NetEase has the least metadata.
  get sources(): IProvider['source'][] { return this.providers.map(p => p.source); }
  matchTrack(query: string, source: IProvider['source']): Promise<ITrack[]> { return this.getProvider(source).matchTrack(query); }
  matchAlbum(query: string, source: IProvider['source']): Promise<IAlbum[]> { return this.getProvider(source).matchAlbum(query); }
  matchArtist(query: string, source: IProvider['source']): Promise<IArtist[]> { return this.getProvider(source).matchArtist(query); }
}

declare global {
  var musicRepository: MusicRepository;
}

if (!global.musicRepository) {
  global.musicRepository = new MusicRepository();
}

export default global.musicRepository;
