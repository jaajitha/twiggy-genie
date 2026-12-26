import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { addToCart, GuardrailError, listUserOrders, placeOrder, previewOrder, viewCart } from '@/lib/commerce';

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
      sync_items?: Array<{ dish_id: string; quantity: number }>;
    };

    if (Array.isArray(body.sync_items) && body.sync_items.length > 0) {
      const existing = await viewCart(user);
      if (existing.item_count === 0) {
        for (let i = 0; i < body.sync_items.length; i++) {
          const item = body.sync_items[i];
          if (item?.dish_id && Number(item.quantity) > 0) {
            await addToCart(user, {
              dish_id: item.dish_id,
              quantity: Number(item.quantity),
              mode: 'set',
              replace_cart: i === 0,
            }).catch(() => {});
          }
        }
      }
    }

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
