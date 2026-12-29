import { NextRequest, NextResponse } from 'next/server';
import ListenBrainz from '@/lib/listenbrainz';

// Does this ListenBrainz user exist? Checked once, when the username is entered.
export async function GET(req: NextRequest) {
  const name = req.nextUrl.searchParams.get('name')?.trim();
  if (!name) return NextResponse.json({ error: "Parameter 'name' is required" }, { status: 400 });

  try {
    return NextResponse.json({ exists: await ListenBrainz.userExists(name) });
  } catch (err) {
    logger.error({ err }, '[ListenBrainz] User check failed');
    return NextResponse.json({ error: 'Could not reach ListenBrainz' }, { status: 502 });
  }
}
