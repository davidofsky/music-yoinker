import { IAlbum } from '@/app/interfaces/album.interface';

const MAX_DAYS_APART = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const releaseKey = (album: IAlbum) => JSON.stringify([
  album.source,
  album.artists?.[0]?.id,
  album.title.toLowerCase().replace(/\s+/g, ' ').trim(),
  album.version?.toLowerCase(),
  album.numberOfTracks,
]);

const closeInTime = (a: IAlbum, b: IAlbum) =>
  a.releaseDate === b.releaseDate
  || Math.abs(Date.parse(a.releaseDate) - Date.parse(b.releaseDate)) <= MAX_DAYS_APART * DAY_MS;

// The one you already have, otherwise the explicit one: the other is usually its censored version.
const preference = (album: IAlbum) => (album.isDownloaded ? 2 : 0) + (album.explicit ? 1 : 0);

// Sources list the same release several times. Editions with other tracks, and other releases
// that share a title, stay separate.
export function mergeDuplicateReleases<T extends IAlbum>(albums: T[]): T[] {
  const merged: T[] = [];
  const positions = new Map<string, number[]>();

  for (const album of albums) {
    const key = releaseKey(album);
    const sameKey = positions.get(key) ?? [];
    const position = sameKey.find(i => closeInTime(merged[i], album));
    if (position === undefined) {
      positions.set(key, [...sameKey, merged.length]);
      merged.push(album);
    } else if (preference(album) > preference(merged[position])) {
      merged[position] = album;
    }
  }
  return merged;
}
