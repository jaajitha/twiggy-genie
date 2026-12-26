import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, extractBearerOrCookieToken, revokeToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const token = extractBearerOrCookieToken(req);
  if (token) {
    await revokeToken(token).catch(() => {});
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(AUTH_COOKIE_NAME);
  return res;
}
