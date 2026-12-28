import { NextResponse } from 'next/server';
import Downloader from '@/lib/downloader';
import following from '@/lib/following';
import { addDownloadStatus, handleApiCall } from '@/lib/apiUtils';

export async function GET() {
  const { data, error } = await handleApiCall(
    async () => addDownloadStatus(following.newReleases(), (album) => Downloader.IsAlbumDownloaded(album)),
    'Retrieve failed'
  );

  return error || NextResponse.json(data);
}
