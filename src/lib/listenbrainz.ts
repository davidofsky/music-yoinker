import axios, { AxiosRequestConfig } from 'axios';
import Version from './version';

// Public ListenBrainz data: no API key or token needed for anything used here.
const API_URL = 'https://api.listenbrainz.org/1';
const LABS_URL = 'https://labs.api.listenbrainz.org';

// From the labs similar-recordings / similar-artists pages.
const SIMILAR_RECORDINGS_ALGORITHM = 'session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30';
const SIMILAR_ARTISTS_ALGORITHM = 'session_based_days_7500_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';

export type ListenBrainzRange = 'week' | 'month' | 'quarter' | 'all_time';

export interface LbTrack {
  artist: string;
  title: string;
  mbid?: string;
  listenCount?: number;
}

export interface LbArtist {
  name: string;
  mbid?: string;
  listenCount?: number;
}

// A similar track or artist; `score` is a raw count, `seed` the MBID it is similar to.
export interface LbSimilar {
  name: string;
  artist?: string;
  score: number;
  seed: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
class ListenBrainz {
  private static readonly headers = { 'User-Agent': `music-yoinker/${Version.APP_VERSION}` };

  // Retries once on 429, after the wait the API asks for.
  private static async request<T>(config: AxiosRequestConfig): Promise<{ status: number; data: T }> {
    for (let attempt = 0; ; attempt++) {
      const res = await axios.request<T>({ timeout: 30000, ...config, headers: this.headers, validateStatus: () => true });
      if (res.status === 429 && attempt === 0) {
        const wait = Number(res.headers['x-ratelimit-reset-in']) || 5;
        await new Promise(r => setTimeout(r, wait * 1000));
        continue;
      }
      if (res.status >= 400) {
        const reason = (res.data as any)?.error;
        throw new Error(`[ListenBrainz] ${config.url} failed with HTTP ${res.status}${reason ? `: ${reason}` : ''}`);
      }
      return { status: res.status, data: res.data };
    }
  }

  static async userExists(user: string): Promise<boolean> {
    const res = await axios.get(`${API_URL}/user/${encodeURIComponent(user)}/listen-count`, {
      headers: this.headers, timeout: 15000, validateStatus: () => true,
    });
    if (res.status === 404) return false;
    if (res.status >= 400) throw new Error(`[ListenBrainz] user lookup failed with HTTP ${res.status}`);
    return true;
  }

  // 204 = stats not calculated yet: no data rather than an error.
  static async getTopRecordings(user: string, range: ListenBrainzRange, count: number): Promise<LbTrack[]> {
    const { status, data } = await this.request<any>({ url: `${API_URL}/stats/user/${encodeURIComponent(user)}/recordings`, params: { range, count } });
    if (status === 204) return [];
    return (data?.payload?.recordings ?? []).map((r: any) => ({
      artist: r.artist_name, title: r.track_name, mbid: r.recording_mbid, listenCount: r.listen_count,
    }));
  }

  static async getTopArtists(user: string, range: ListenBrainzRange, count: number): Promise<LbArtist[]> {
    const { status, data } = await this.request<any>({ url: `${API_URL}/stats/user/${encodeURIComponent(user)}/artists`, params: { range, count } });
    if (status === 204) return [];
    return (data?.payload?.artists ?? []).map((a: any) => ({ name: a.artist_name, mbid: a.artist_mbid, listenCount: a.listen_count }));
  }

  static async getRecentListens(user: string, count: number): Promise<LbTrack[]> {
    const { data } = await this.request<any>({ url: `${API_URL}/user/${encodeURIComponent(user)}/listens`, params: { count } });
    return (data?.payload?.listens ?? []).map((l: any) => {
      const tm = l.track_metadata ?? {};
      return {
        artist: tm.artist_name,
        title: tm.track_name,
        mbid: tm.mbid_mapping?.recording_mbid ?? tm.additional_info?.recording_mbid,
      };
    });
  }

  // One request for all seeds.
  static async getSimilarRecordings(mbids: string[]): Promise<LbSimilar[]> {
    if (mbids.length === 0) return [];
    const { data } = await this.request<any[]>({
      method: 'POST', url: `${LABS_URL}/similar-recordings/json`,
      data: [{ recording_mbids: mbids, algorithm: SIMILAR_RECORDINGS_ALGORITHM }],
    });
    return (data ?? []).map(r => ({ name: r.recording_name, artist: r.artist_credit_name, score: r.score, seed: r.reference_mbid }));
  }

  static async getSimilarArtists(mbids: string[]): Promise<LbSimilar[]> {
    if (mbids.length === 0) return [];
    const { data } = await this.request<any[]>({
      method: 'POST', url: `${LABS_URL}/similar-artists/json`,
      data: [{ artist_mbids: mbids, algorithm: SIMILAR_ARTISTS_ALGORITHM }],
    });
    return (data ?? []).map(a => ({ name: a.name, score: a.score, seed: a.reference_mbid }));
  }
}

export default ListenBrainz;
