import { NextResponse } from 'next/server';
import { AUTH_COOKIE_NAME, loginDemoUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const { user, token } = await loginDemoUser();
    const res = NextResponse.json({ user, token });
    res.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Demo login failed' },
      { status: 500 }
    );
  }
}
