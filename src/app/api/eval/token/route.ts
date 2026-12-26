import { NextResponse } from 'next/server';
import { createEvalUserAndToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      diet?: string;
      allergens?: string[];
      city?: string;
      budget?: number;
      address?: string;
      name?: string;
    };

    const { token, user } = await createEvalUserAndToken({
      diet: body.diet,
      allergens: Array.isArray(body.allergens) ? body.allergens : [],
      city: body.city,
      budget: body.budget,
      address: body.address,
      name: body.name,
    });

    return NextResponse.json({
      token,
      user_id: user.id,
      profile: {
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        address: user.address,
        budget: user.budget,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create eval token' },
      { status: 400 }
    );
  }
}
