import { NextResponse } from 'next/server';
import { loginUser, setAuthCookiesOnResponse } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const limited = enforceRateLimit(req, {
    bucket: 'auth_login',
    max: 15,
    windowMs: 60_000,
  });
  if (limited) return limited;

  try {
    const body = await req.json();
    const { user, token } = await loginUser({
      email: body.email || '',
      password: body.password || '',
    });

    const res = NextResponse.json(
      { user, token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    await setAuthCookiesOnResponse(res, user, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Login failed' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
