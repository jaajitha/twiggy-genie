import { NextResponse } from 'next/server';
import { completePasswordReset, requestPasswordReset, setAuthCookiesOnResponse } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const limited = enforceRateLimit(req, {
    bucket: 'forgot_password',
    max: 8,
    windowMs: 60_000,
  });
  if (limited) return limited;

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
      {
        ok: true,
        email: result.email,
        expires_in_minutes: result.expires_in_minutes,
        delivery_mode: result.delivery_mode,
        ...(result.delivery_mode === 'demo'
          ? { verification_code: result.verification_code }
          : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Password reset failed' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
