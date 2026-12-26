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
  const ephemeral_db = Boolean(
    process.env.VERCEL &&
      !process.env.DATABASE_URL_POOLED &&
      !process.env.DATABASE_URL &&
      !process.env.POSTGRES_URL
  );
  return NextResponse.json(
    { user, memory, vibe, ephemeral_db },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
