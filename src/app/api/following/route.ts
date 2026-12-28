import { NextResponse } from 'next/server';
import following from '@/lib/following';
import { handleApiCall } from '@/lib/apiUtils';
import { MusicSource } from '@/app/interfaces/source.interface';

const SOURCES: MusicSource[] = ['tidal', 'qobuz', 'netease'];

const badRequest = () => NextResponse.json({ error: 'Invalid artist' }, { status: 400 });

const parseArtist = (id: unknown, source: unknown) =>
  typeof id === 'string' && /^\w+$/.test(id) && SOURCES.includes(source as MusicSource)
    ? { id, source: source as MusicSource }
    : null;

export async function GET() {
  const { data, error } = await handleApiCall(async () => following.list(), 'Retrieve failed');
  return error || NextResponse.json(data);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const artist = parseArtist(body?.id, body?.source);
  if (!artist || typeof body.name !== 'string' || !body.name.trim()) return badRequest();

  const picture = typeof body.picture === 'string' && body.picture.startsWith('https://') ? body.picture : '';
  const { data, error } = await handleApiCall(async () => {
    following.follow({ ...artist, name: body.name, picture });
    return following.list();
  }, 'Failed to follow artist');
  return error || NextResponse.json(data);
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => null);
  const artist = parseArtist(body?.id, body?.source);
  if (!artist || typeof body.autoDownload !== 'boolean') return badRequest();

  const { data, error } = await handleApiCall(async () => {
    const found = following.setAutoDownload(artist.id, artist.source, body.autoDownload);
    return found ? following.list() : null;
  }, 'Failed to update artist');
  if (error) return error;
  return data ? NextResponse.json(data) : NextResponse.json({ error: 'Artist is not followed' }, { status: 404 });
}

export async function DELETE(req: Request) {
  const params = new URL(req.url).searchParams;
  const artist = parseArtist(params.get('id'), params.get('source'));
  if (!artist) return badRequest();

  const { data, error } = await handleApiCall(async () => {
    following.unfollow(artist.id, artist.source);
    return following.list();
  }, 'Failed to unfollow artist');
  return error || NextResponse.json(data);
}
