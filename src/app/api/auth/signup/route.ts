import { NextResponse } from 'next/server';
import { setAuthCookiesOnResponse, signupUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { user, token } = await signupUser({
      email: body.email,
      password: body.password,
      name: body.name || '',
      city: body.city,
      address: body.address,
      diet: body.diet,
      allergens: body.allergens,
      budget: body.budget,
    });

    const res = NextResponse.json(
      { user, token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    await setAuthCookiesOnResponse(res, user, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Signup failed' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
