import { NextResponse } from 'next/server';
import { loginDemoUser, setAuthCookiesOnResponse } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const { user, token } = await loginDemoUser();
    const res = NextResponse.json(
      { user, token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    await setAuthCookiesOnResponse(res, user, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Demo login failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
