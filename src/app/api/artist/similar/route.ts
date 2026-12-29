import { NextResponse } from 'next/server';
import SimilarArtists from '@/lib/similarArtists';
import { getQueryParam, validateRequiredParam, handleApiCall } from '@/lib/apiUtils';

export async function GET(req: Request) {
  const name = getQueryParam(req, 'name');
  const source = getQueryParam(req, 'source');
  const validationError = validateRequiredParam(name, 'name');
  if (validationError) return validationError;

  const { data, error } = await handleApiCall(
    () => SimilarArtists.get(name!, source),
    'Could not load similar artists'
  );

  return error || NextResponse.json(data);
}
