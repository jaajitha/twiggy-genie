import { NextResponse } from 'next/server';
import { completePasswordReset, requestPasswordReset, setAuthCookiesOnResponse } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: 'request' | 'reset';
      email?: string;
      code?: string;
      new_password?: string;
    };

    if (body.action === 'reset') {
      const { user, token } = await completePasswordReset({
        email: body.email || '',
        code: body.code || '',
        newPassword: body.new_password || '',
      });
      const res = NextResponse.json(
        { ok: true, user, token },
        { headers: { 'Cache-Control': 'no-store' } }
      );
      await setAuthCookiesOnResponse(res, user, token);
      return res;
    }

    const result = await requestPasswordReset(body.email || '');
    return NextResponse.json(
      { ok: true, ...result },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Password reset failed' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
