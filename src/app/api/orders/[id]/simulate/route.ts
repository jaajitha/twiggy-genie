import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { advanceOrderSimulation, GuardrailError } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;

  try {
    const order = await advanceOrderSimulation(user, id);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 404 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Simulation failed' },
      { status: 400 }
    );
  }
}
