import { ITrack } from './track.interface';

export interface IWantedTrack {
  track: ITrack;
  attempts: number;
  error: string;
  nextAttemptAt: number | null;
  lossyFile?: string;
}
