const cache = new Map<string, Promise<string | null>>();

const smallArtwork = (url: string) => url
  .replace(/\?param=640y640$/, '?param=64y64') // NetEase
  .replace(/_600\.jpg$/, '_150.jpg') // Qobuz
  .replace(/\/640x640\.jpg$/, '/80x80.jpg'); // Tidal

/**
 * Tidal only ships a vibrant colour for full albums (not singles) and Qobuz ships none at all,
 * so it is extracted here instead. This runs in the browser on purpose: the artwork is already
 * downloaded for display, and both CDNs allow cross-origin reads.
 */
export const getVibrantColor = (imageUrl: string): Promise<string | null> => {
  const cached = cache.get(imageUrl);
  if (cached) return cached;

  const pending = (async () => {
    try {
      const { Vibrant } = await import('node-vibrant/browser');
      // Without maxDimension it shrinks any artwork to a fifth, which leaves too little of a small one.
      const palette = await new Vibrant(smallArtwork(imageUrl), { maxDimension: 128 }).getPalette();
      return palette.Vibrant?.hex ?? palette.Muted?.hex ?? null;
    } catch {
      // Unreadable or cross-origin-blocked artwork: the caller keeps its default.
      return null;
    }
  })();

  cache.set(imageUrl, pending);
  return pending;
};
