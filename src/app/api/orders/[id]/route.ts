import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { GuardrailError, trackOrder } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;

  try {
    const order = await trackOrder(user, id);
    return NextResponse.json({ order });
  } catch (err) {
    if (err instanceof GuardrailError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 404 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Track failed' },
      { status: 400 }
    );
  }
}
