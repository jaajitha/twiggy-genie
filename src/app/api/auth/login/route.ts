import { NextResponse } from 'next/server';
import { loginUser, setAuthCookiesOnResponse } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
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
