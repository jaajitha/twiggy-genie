import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { addToCart, clearCart, GuardrailError, viewCart } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const cart = await viewCart(user);
  return NextResponse.json({ cart });
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const res = await addToCart(user, {
      dish_id: body.dish_id,
      quantity: body.quantity,
      mode: body.mode,
      replace_dish_id: body.replace_dish_id,
      replace_cart: body.replace_cart,
    });
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { ok: false, error: err.code, message: err.message, ...err.details },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Cart update failed' },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  await clearCart(user.id);
  const cart = await viewCart(user);
  return NextResponse.json({ ok: true, cart });
}
