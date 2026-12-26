import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import {
  addGroupOrderItem,
  checkoutGroupOrder,
  getGroupOrder,
  GuardrailError,
  joinGroupOrder,
} from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  try {
    const group = await getGroupOrder(code);
    return NextResponse.json({ group });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 404 });
    }
    return NextResponse.json({ error: 'Failed to load group order' }, { status: 400 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  try {
    const body = await req.json();
    if (body.action === 'join') {
      const res = await joinGroupOrder(code, {
        name: body.name || 'Friend',
        diet: body.diet,
        allergens: body.allergens,
      });
      return NextResponse.json(res);
    }

    if (body.action === 'add_item') {
      const group = await addGroupOrderItem(code, {
        member_id: body.member_id,
        dish_id: body.dish_id,
        quantity: body.quantity,
      });
      return NextResponse.json({ group });
    }

    if (body.action === 'checkout') {
      const user = await authenticateRequest(req);
      if (!user) return NextResponse.json({ error: 'Host authentication required' }, { status: 401 });
      const res = await checkoutGroupOrder(user, code, Boolean(body.confirm_high_value));
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: 'Unknown group action' }, { status: 400 });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json(
        { ok: false, error: err.code, message: err.message, ...err.details },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Group operation failed' },
      { status: 400 }
    );
  }
}
