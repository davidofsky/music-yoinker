import { NextResponse } from 'next/server';
import Downloader from '@/lib/downloader';
import wanted from '@/lib/wanted';
import { getQueryParam, validateRequiredParam, handleApiCall } from '@/lib/apiUtils';

export async function GET() {
  const { data, error } = await handleApiCall(async () => Downloader.GetWanted(), 'Retrieve failed');
  return error || NextResponse.json(data);
}

export async function POST() {
  const { data, error } = await handleApiCall(async () => {
    Downloader.RetryWanted();
    return Downloader.GetWanted();
  }, 'Failed to retry');
  return error || NextResponse.json(data);
}

export async function DELETE(req: Request) {
  const key = getQueryParam(req, 'key');
  const validationError = validateRequiredParam(key, 'key');
  if (validationError) return validationError;

  const { data, error } = await handleApiCall(async () => {
    wanted.remove(key!);
    return Downloader.GetWanted();
  }, 'Failed to remove');
  return error || NextResponse.json(data);
}
