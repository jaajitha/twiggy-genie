import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { GuardrailError, listUserOrders, placeOrder, previewOrder } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orders = await listUserOrders(user.id);
  return NextResponse.json({ orders });
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const action = new URL(req.url).searchParams.get('action');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      confirmation_id?: string;
      confirm_high_value?: boolean;
    };

    if (action === 'preview' || body.action === 'preview') {
      const preview = await previewOrder(user);
      return NextResponse.json(preview);
    }

    const order = await placeOrder(user, {
      confirmation_id: body.confirmation_id || '',
      confirm_high_value: Boolean(body.confirm_high_value),
    });
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { ok: false, error: err.code, message: err.message, ...err.details },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Order request failed' },
      { status: 400 }
    );
  }
}
