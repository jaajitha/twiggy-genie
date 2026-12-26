import { NextResponse } from 'next/server';
import { clearAuthCookiesOnResponse, extractBearerOrCookieToken, revokeToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const token = extractBearerOrCookieToken(req);
  if (token) {
    await revokeToken(token).catch(() => {});
  }
  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  clearAuthCookiesOnResponse(res);
  return res;
}
