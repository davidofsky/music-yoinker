import JsonFile from './jsonFile';
import { ITrack } from '@/app/interfaces/track.interface';
import { IWantedTrack } from '@/app/interfaces/wanted.interface';
import { MusicSource } from '@/app/interfaces/source.interface';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

class Wanted {
  private static readonly RETRY_HOURS = [1, 6, 24];
  private static readonly MAX_ATTEMPTS = 14;

  private file = new JsonFile<IWantedTrack>('wanted.json');
  private items: Map<string, IWantedTrack> | null = null;

  public key(track: { id: number | string; source?: MusicSource }): string {
    return `${track.source ?? 'tidal'}:${track.id}`;
  }

  private load(): Map<string, IWantedTrack> {
    this.items ??= new Map(this.file.read().map(item => [this.key(item.track), item]));
    return this.items;
  }

  private save() {
    this.file.write(this.list());
  }

  public list(): IWantedTrack[] {
    return [...this.load().values()];
  }

  public add(track: ITrack, error: string, canRetry = true) {
    const key = this.key(track);
    const previous = this.load().get(key);
    if (previous?.lossyFile) return;
    const attempts = previous ? previous.attempts + 1 : 1;

    let nextAttemptAt: number | null = null;
    if (canRetry && attempts < Wanted.MAX_ATTEMPTS) {
      const index = Math.min(attempts, Wanted.RETRY_HOURS.length) - 1;
      nextAttemptAt = Date.now() + Wanted.RETRY_HOURS[index] * HOUR_MS;
    }

    this.load().set(key, { track, attempts, error, nextAttemptAt });
    this.save();
  }

  public addLossy(track: ITrack, lossyFile: string) {
    this.load().set(this.key(track), {
      track,
      attempts: 0,
      error: 'Only an MP3 was available',
      nextAttemptAt: Date.now() + HOUR_MS,
      lossyFile,
    });
    this.save();
  }

  public postponeLossy(item: IWantedTrack, error: string, days: number) {
    item.attempts++;
    item.error = error;
    item.nextAttemptAt = Date.now() + days * DAY_MS;
    this.save();
  }

  public retryLossy() {
    for (const item of this.list()) {
      if (item.lossyFile) item.nextAttemptAt = Date.now();
    }
    this.save();
  }

  public remove(key: string): boolean {
    const removed = this.load().delete(key);
    if (removed) this.save();
    return removed;
  }

  public due(): IWantedTrack[] {
    return this.list().filter(item => !item.lossyFile && this.isDue(item));
  }

  public dueLossy(): IWantedTrack[] {
    return this.list().filter(item => item.lossyFile && this.isDue(item));
  }

  private isDue(item: IWantedTrack): boolean {
    return item.nextAttemptAt !== null && item.nextAttemptAt <= Date.now();
  }
}

declare global {
  var wanted: Wanted;
}

if (!global.wanted) {
  global.wanted = new Wanted();
}

export default global.wanted;
