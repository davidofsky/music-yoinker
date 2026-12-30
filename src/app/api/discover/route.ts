import { NextRequest, NextResponse } from 'next/server';
import discovery from '@/lib/discovery';

export async function GET(req: NextRequest) {
  const user = req.nextUrl.searchParams.get('user')?.trim();
  if (!user) return NextResponse.json({ error: "Parameter 'user' is required" }, { status: 400 });

  const refresh = req.nextUrl.searchParams.get('refresh') === '1';

  try {
    return NextResponse.json(await discovery.getFeed(user, refresh));
  } catch (err) {
    logger.error({ err }, '[Discovery] Building feed failed');
    return NextResponse.json({ error: 'Could not build the discovery feed' }, { status: 502 });
  }
}
