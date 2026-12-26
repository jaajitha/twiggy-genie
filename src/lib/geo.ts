export interface CityInfo {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
  weatherLabel: string;
  tempC: number;
  weatherTip: string;
}

export const CITIES: Record<string, CityInfo> = {
  Bengaluru: {
    name: 'Bengaluru',
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: '100 Feet Road, Indiranagar, Bengaluru',
    weatherLabel: 'Breezy & Pleasant',
    tempC: 23,
    weatherTip: 'Crisp masala dosa or spicy Manchurian weather',
  },
  Mumbai: {
    name: 'Mumbai',
    lat: 19.05897,
    lng: 72.87822,
    defaultAddress: 'Linking Road, Bandra West, Mumbai',
    weatherLabel: 'Coastal Breeze',
    tempC: 28,
    weatherTip: 'Tangy chaat and hot pav specials hit the spot',
  },
  Delhi: {
    name: 'Delhi',
    lat: 28.62248,
    lng: 77.21457,
    defaultAddress: 'Block B, Connaught Place, New Delhi',
    weatherLabel: 'Cool North Wind',
    tempC: 19,
    weatherTip: 'Rich curries, steaming tandoor & warm gulab jamun',
  },
  Hyderabad: {
    name: 'Hyderabad',
    lat: 17.38923,
    lng: 78.48036,
    defaultAddress: 'Road No. 12, Banjara Hills, Hyderabad',
    weatherLabel: 'Clear Evening',
    tempC: 26,
    weatherTip: 'Fragrant dum biryani & Irani chai cravings',
  },
  Chennai: {
    name: 'Chennai',
    lat: 13.06893,
    lng: 80.27467,
    defaultAddress: 'Anna Salai, Teynampet, Chennai',
    weatherLabel: 'Warm Coastal',
    tempC: 29,
    weatherTip: 'Light idli-vada, coastal seafood or chilled desserts',
  },
  Pune: {
    name: 'Pune',
    lat: 18.51159,
    lng: 73.87447,
    defaultAddress: 'Lane 7, Koregaon Park, Pune',
    weatherLabel: 'Crisp Highland',
    tempC: 22,
    weatherTip: 'Fiery street chaat or comforting paneer biryani',
  },
};

const LOCALITY_COORDS: Record<string, { city: string; lat: number; lng: number }> = {
  indiranagar: { city: 'Bengaluru', lat: 12.9784, lng: 77.6408 },
  koramangala: { city: 'Bengaluru', lat: 12.9352, lng: 77.6245 },
  whitefield: { city: 'Bengaluru', lat: 12.9698, lng: 77.7500 },
  jayanagar: { city: 'Bengaluru', lat: 12.9308, lng: 77.5838 },
  bandra: { city: 'Mumbai', lat: 19.0596, lng: 72.8295 },
  andheri: { city: 'Mumbai', lat: 19.1136, lng: 72.8697 },
  powai: { city: 'Mumbai', lat: 19.1176, lng: 72.9060 },
  colaba: { city: 'Mumbai', lat: 18.9067, lng: 72.8147 },
  connaught: { city: 'Delhi', lat: 28.6315, lng: 77.2167 },
  saket: { city: 'Delhi', lat: 28.5245, lng: 77.2066 },
  hauz: { city: 'Delhi', lat: 28.5494, lng: 77.2001 },
  banjara: { city: 'Hyderabad', lat: 17.4156, lng: 78.4347 },
  jubilee: { city: 'Hyderabad', lat: 17.4326, lng: 78.4071 },
  gachibowli: { city: 'Hyderabad', lat: 17.4401, lng: 78.3489 },
  adyar: { city: 'Chennai', lat: 13.0012, lng: 80.2565 },
  velachery: { city: 'Chennai', lat: 12.9815, lng: 80.2180 },
  teynampet: { city: 'Chennai', lat: 13.0405, lng: 80.2503 },
  koregaon: { city: 'Pune', lat: 18.5362, lng: 73.8940 },
  kothrud: { city: 'Pune', lat: 18.5074, lng: 73.8077 },
  hinjewadi: { city: 'Pune', lat: 18.5913, lng: 73.7389 },
};

export function normalizeCityName(city?: string | null): string {
  if (!city) return 'Bengaluru';
  const cleaned = city.trim().toLowerCase();
  if (cleaned === 'bangalore' || cleaned === 'bengaluru' || cleaned === 'blr') return 'Bengaluru';
  if (cleaned === 'bombay' || cleaned === 'mumbai' || cleaned === 'bom') return 'Mumbai';
  if (cleaned === 'new delhi' || cleaned === 'delhi' || cleaned === 'ncr' || cleaned === 'del') return 'Delhi';
  if (cleaned === 'hyderabad' || cleaned === 'hyd') return 'Hyderabad';
  if (cleaned === 'madras' || cleaned === 'chennai' || cleaned === 'maa') return 'Chennai';
  if (cleaned === 'pune' || cleaned === 'pnq') return 'Pune';
  for (const key of Object.keys(CITIES)) {
    if (key.toLowerCase() === cleaned) return key;
  }
  return 'Bengaluru';
}

export function resolveAddressCoords(city: string, address?: string | null): {
  city: string;
  address: string;
  lat: number;
  lng: number;
} {
  const normCity = normalizeCityName(city);
  const cityInfo = CITIES[normCity] ?? CITIES.Bengaluru;
  const finalAddress = address?.trim() || cityInfo.defaultAddress;
  const lowerAddr = finalAddress.toLowerCase();

  for (const [hint, loc] of Object.entries(LOCALITY_COORDS)) {
    if (lowerAddr.includes(hint) && loc.city === normCity) {
      return {
        city: normCity,
        address: finalAddress,
        lat: loc.lat,
        lng: loc.lng,
      };
    }
  }

  return {
    city: normCity,
    address: finalAddress,
    lat: cityInfo.lat,
    lng: cityInfo.lng,
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const km = R * 2 * Math.asin(Math.sqrt(a));
  return Math.round(km * 100) / 100;
}

/**
 * Travel minutes from restaurant (lat/lng) to user address (lat/lng).
 * Calibrated for urban Indian delivery speeds (~1.5 min/km, min 3 min).
 */
export function estimateTravelMinutes(distanceKm: number): number {
  return Math.max(3, Math.round(distanceKm * 1.5));
}

export function computeDeliveryEta(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distance_km: number; travel_minutes: number; delivery_eta_minutes: number } {
  const distance_km = haversineKm(userLat, userLng, restLat, restLng);
  const travel_minutes = estimateTravelMinutes(distance_km);
  return {
    distance_km,
    travel_minutes,
    delivery_eta_minutes: prepMinutes + travel_minutes,
  };
}

export function getContextualVibe(city: string): {
  city: string;
  slot: string;
  greeting: string;
  weatherLabel: string;
  tempC: number;
  suggestionHeadline: string;
  quickPrompts: string[];
} {
  const normCity = normalizeCityName(city);
  const info = CITIES[normCity] ?? CITIES.Bengaluru;

  // Use IST (UTC+5:30) so Indian city meal context feels authentic everywhere
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % (24 * 60);
  const istHour = Math.floor(istMinutes / 60);

  if (istHour >= 6 && istHour < 11) {
    return {
      city: normCity,
      slot: 'Morning Tiffin',
      greeting: 'Good morning',
      weatherLabel: info.weatherLabel,
      tempC: info.tempC,
      suggestionHeadline: `Crisp tiffin & breakfast picks for ${info.tempC}°C ${info.weatherLabel.toLowerCase()} in ${normCity}`,
      quickPrompts: [
        'Light breakfast under ₹250 arriving in 30 mins',
        'Hot South Indian tiffin with high rating',
        'Something healthy and mild for morning',
      ],
    };
  }
  if (istHour >= 11 && istHour < 16) {
    return {
      city: normCity,
      slot: 'Lunch Rush',
      greeting: 'Lunch time',
      weatherLabel: info.weatherLabel,
      tempC: info.tempC,
      suggestionHeadline: `Fast lunch bowls & biryanis in ${normCity} (${info.tempC}°C ${info.weatherLabel})`,
      quickPrompts: [
        'Quick lunch under ₹300 arriving within 30 mins',
        'High-rated biryani or thali nearby',
        'Light healthy bowl with fast delivery',
      ],
    };
  }
  if (istHour >= 16 && istHour < 19) {
    return {
      city: normCity,
      slot: 'Chai & Chaat',
      greeting: 'Evening cravings',
      weatherLabel: info.weatherLabel,
      tempC: info.tempC,
      suggestionHeadline: `${info.weatherTip} in ${normCity} (${info.tempC}°C)`,
      quickPrompts: [
        'Spicy street chaat under ₹200',
        'Sweet dessert under ₹150',
        'Bhai kuch chatpata aur spicy bhejo under 250',
      ],
    };
  }
  if (istHour >= 19 && istHour < 23) {
    return {
      city: normCity,
      slot: 'Prime Dinner',
      greeting: 'Dinner time',
      weatherLabel: info.weatherLabel,
      tempC: info.tempC,
      suggestionHeadline: `Dinner favourites in ${normCity} · ${info.tempC}°C ${info.weatherLabel}`,
      quickPrompts: [
        'Order something spicy under ₹300 arriving in 30 mins',
        'Comfort North Indian dinner under ₹350',
        'Dessert under ₹150 to finish dinner',
      ],
    };
  }

  return {
    city: normCity,
    slot: 'Late Night',
    greeting: 'Midnight cravings',
    weatherLabel: info.weatherLabel,
    tempC: info.tempC,
    suggestionHeadline: `Late-night kitchens still open in ${normCity}`,
    quickPrompts: [
      'Late night biryani or dosa under ₹350',
      'Quick midnight snack under ₹250',
      'Something sweet under ₹200',
    ],
  };
}
