import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import {
  advanceOrderSimulation,
  ensureEphemeralOrderHydrated,
  GuardrailError,
  trackOrder,
} from '@/lib/commerce';
import { Order } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      check_only?: boolean;
      sync_order?: Order;
    };
    await ensureEphemeralOrderHydrated(user, body.sync_order);
    const order = body.check_only
      ? await trackOrder(user, id)
      : await advanceOrderSimulation(user, id);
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
