import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { cancelOrder, GuardrailError } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;

  try {
    const order = await cancelOrder(user, id);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { ok: false, error: err.code, message: err.message },
        { status: err.code === 'ORDER_NOT_FOUND' ? 404 : 422 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Cancel failed' },
      { status: 400 }
    );
  }
}
