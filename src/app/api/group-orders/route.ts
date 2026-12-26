import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createGroupOrder } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const group = await createGroupOrder(user);
    return NextResponse.json({ group });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create group order' },
      { status: 400 }
    );
  }
}
