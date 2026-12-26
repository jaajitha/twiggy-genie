import { NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { searchRestaurants } from '@/lib/commerce';
import { CITIES, normalizeCityName } from '@/lib/geo';
import { UserProfile } from '@/lib/types';

export const dynamic = 'force-dynamic';

function guestViewer(cityParam?: string | null): UserProfile {
  const city = cityParam && cityParam.toLowerCase() !== 'all' ? normalizeCityName(cityParam) : 'Bengaluru';
  const info = CITIES[city] ?? CITIES.Bengaluru;
  return {
    id: 'guest_viewer',
    email: 'guest@twiggy.local',
    name: 'Guest',
    city,
    address: info.defaultAddress,
    address_lat: info.lat,
    address_lng: info.lng,
    diet: 'nonveg',
    allergens: [],
    budget: 500,
    is_eval: false,
    created_at: new Date().toISOString(),
  };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sp = url.searchParams;
  const authUser = await authenticateRequest(req);
  const user = authUser ?? guestViewer(sp.get('city'));

  const num = (key: string) => {
    const val = sp.get(key);
    return val !== null && val !== '' && !Number.isNaN(Number(val)) ? Number(val) : undefined;
  };
  const bool = (key: string) => {
    const val = sp.get(key);
    if (val === 'true' || val === '1') return true;
    if (val === 'false' || val === '0') return false;
    return undefined;
  };

  try {
    const data = await searchRestaurants(user, {
      city: sp.get('city') || undefined,
      query: sp.get('query') || sp.get('q') || undefined,
      cuisine: sp.get('cuisine') || undefined,
      veg_only: bool('veg_only'),
      jain_only: bool('jain_only'),
      max_price: num('max_price'),
      min_rating: num('min_rating'),
      max_eta_minutes: num('max_eta_minutes'),
      min_spice: num('min_spice'),
      max_spice: num('max_spice'),
      price_band: num('price_band'),
      open_only: bool('open_only'),
      limit: num('limit'),
      include_raw_description: bool('include_raw'),
    });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Search failed' },
      { status: 400 }
    );
  }
}
