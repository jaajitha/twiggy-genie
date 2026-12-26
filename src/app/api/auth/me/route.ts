import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getUserPreferenceMemory } from '@/lib/commerce';
import { getContextualVibe } from '@/lib/geo';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ user: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const memory = await getUserPreferenceMemory(user.id);
  const vibe = getContextualVibe(user.city);
  return NextResponse.json({ user, memory, vibe }, { headers: { 'Cache-Control': 'no-store' } });
}
