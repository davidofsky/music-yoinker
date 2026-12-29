import { NextResponse } from 'next/server';
import importer from '@/lib/importer';
import Downloader from '@/lib/downloader';
import { handleApiCall } from '@/lib/apiUtils';
import { ImportResult, ImportSong } from '@/app/interfaces/import.interface';

const MAX_BATCH = 20;

// Looks up songs from an imported playlist, and whether they are in the library.
export async function POST(req: Request) {
  const { data, error } = await handleApiCall(async () => {
    const items = await req.json();
    if (!Array.isArray(items) || items.length > MAX_BATCH) throw new Error('Invalid batch');
    const songs = items.map((i): ImportSong => ({
      title: String(i?.title ?? ''),
      artists: Array.isArray(i?.artists) && i.artists.length > 0 ? i.artists.map(String) : [''],
      album: String(i?.album ?? ''),
      albumArtist: String(i?.albumArtist ?? ''),
      durationMs: Number(i?.durationMs) || 0,
      isrc: String(i?.isrc ?? ''),
    }));

    const results: ImportResult[] = [];
    for (const song of songs) {
      if (await Downloader.IsSongInLibrary(song)) {
        results.push({ status: 'library' });
        continue;
      }
      const [result] = await importer.match([song]);
      if (result.status === 'found') {
        const isDownloaded = Downloader.IsTrackFileDownloaded(result.track, song.albumArtist);
        results.push({ ...result, track: { ...result.track, isDownloaded } });
      } else {
        results.push(result);
      }
    }
    return results;
  }, 'Matching failed');

  return error || NextResponse.json(data);
}
