import { NextResponse } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  authenticateRequest,
  getCookieFromRequest,
  issueTokenForUser,
  setAuthCookiesOnResponse,
  updateUserProfile,
} from '@/lib/auth';
import { getUserPreferenceMemory } from '@/lib/commerce';
import { getContextualVibe } from '@/lib/geo';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const memory = await getUserPreferenceMemory(user.id);
  const vibe = getContextualVibe(user.city);
  return NextResponse.json({ user, memory, vibe }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PATCH(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = await req.json();
    const updated = await updateUserProfile(user.id, {
      name: body.name,
      city: body.city,
      address: body.address,
      diet: body.diet,
      allergens: body.allergens,
      budget: body.budget,
    });
    const memory = await getUserPreferenceMemory(updated.id);
    const vibe = getContextualVibe(updated.city);
    const res = NextResponse.json(
      { user: updated, memory, vibe },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    const existingCookieToken = getCookieFromRequest(req, AUTH_COOKIE_NAME);
    if (existingCookieToken) {
      await setAuthCookiesOnResponse(res, updated, existingCookieToken);
    }
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update profile' },
      { status: 400 }
    );
  }
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const token = await issueTokenForUser(user.id, 'mcp_manual');
  return NextResponse.json({ token });
}
