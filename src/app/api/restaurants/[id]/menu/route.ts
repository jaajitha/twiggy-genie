import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { getMenu } from '@/lib/commerce';
import { CITIES } from '@/lib/geo';
import { UserProfile } from '@/lib/types';

export const dynamic = 'force-dynamic';

const GUEST_VIEWER: UserProfile = {
  id: 'guest_viewer',
  email: 'guest@twiggy.local',
  name: 'Guest',
  city: 'Bengaluru',
  address: CITIES.Bengaluru.defaultAddress,
  address_lat: CITIES.Bengaluru.lat,
  address_lng: CITIES.Bengaluru.lng,
  diet: 'nonveg',
  allergens: [],
  budget: 500,
  is_eval: false,
  created_at: new Date().toISOString(),
};

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const authUser = await authenticateRequest(req);
  const user = authUser ?? GUEST_VIEWER;
  const sp = new URL(req.url).searchParams;

  const num = (key: string) => {
    const val = sp.get(key);
    return val !== null && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : undefined;
  };

  try {
    const data = await getMenu(user, id, {
      safe_only: sp.get('safe_only') === 'true',
      query: sp.get('query') || undefined,
      max_price: num('max_price'),
      min_spice: num('min_spice'),
      max_spice: num('max_spice'),
      max_eta_minutes: num('max_eta_minutes'),
      include_raw_description: sp.get('include_raw') === 'true',
    });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Menu lookup failed' },
      { status: 404 }
    );
  }
}
