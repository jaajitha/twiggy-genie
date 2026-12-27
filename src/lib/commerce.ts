import crypto from 'node:crypto';
import { getDb } from './db';
import { CITIES, computeDeliveryEta, normalizeCityName } from './geo';
import {
  evaluateDishSafety,
  HIGH_VALUE_THRESHOLD_INR,
  normalizeAllergens,
  normalizeDiet,
  sanitizeCatalogText,
} from './guardrails';
import {
  CartItem,
  CartSummary,
  Diet,
  Dish,
  DishWithSafety,
  GroupOrder,
  GroupOrderItem,
  GroupOrderMember,
  Order,
  OrderItemRecord,
  OrderStatus,
  OrderTimelineEvent,
  Restaurant,
  RestaurantWithEta,
  UserPreferenceMemory,
  UserProfile,
  VegType,
} from './types';

interface DbRestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number | boolean;
  price_band: number;
}

interface DbDishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: number | boolean;
  spice_level: number;
  allergens: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

interface DbOrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  items_json: string;
  subtotal: number;
  total: number;
  delivery_address: string;
  city: string;
  estimated_eta_minutes: number;
  timeline_json: string;
  confirmation_id: string;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
  sim_offset_ms: number;
}

function rowToRestaurant(row: DbRestaurantRow, includeRaw = false): Restaurant {
  const sanitized = sanitizeCatalogText(row.description);
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: sanitized.sanitized,
    ...(includeRaw ? { raw_description: row.description } : {}),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

function rowToDish(row: DbDishRow): Dish {
  let allergens: string[] = [];
  try {
    const parsed = JSON.parse(row.allergens || '[]');
    if (Array.isArray(parsed)) allergens = normalizeAllergens(parsed);
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type as VegType,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens,
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function rowToOrder(row: DbOrderRow): Order {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status as OrderStatus,
    items: JSON.parse(row.items_json || '[]') as OrderItemRecord[],
    subtotal: Number(row.subtotal),
    total: Number(row.total),
    delivery_address: row.delivery_address,
    city: row.city,
    estimated_eta_minutes: Number(row.estimated_eta_minutes),
    timeline: JSON.parse(row.timeline_json || '[]') as OrderTimelineEvent[],
    confirmation_id: row.confirmation_id,
    placed_at: row.placed_at,
    updated_at: row.updated_at,
    cancelled_at: row.cancelled_at,
  };
}

export interface SearchRestaurantsParams {
  city?: string;
  query?: string;
  restaurant?: string;
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  price_band?: number;
  open_only?: boolean;
  limit?: number;
  include_raw_description?: boolean;
}

export interface SearchRestaurantResult extends RestaurantWithEta {
  matching_dishes: DishWithSafety[];
}

function editDistance1(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

const TOKEN_SYNONYMS: Record<string, string[]> = {
  szechuan: ['schezwan'],
  schezuan: ['schezwan'],
  sechuan: ['schezwan'],
  shezwan: ['schezwan'],
  sezwan: ['schezwan'],
  biriyani: ['biryani'],
  briyani: ['biryani'],
  panner: ['paneer'],
  masla: ['masala'],
  dossa: ['dosa'],
  idly: ['idli'],
  vadda: ['vada'],
  sambhar: ['sambar'],
  chilli: ['chili'],
  chili: ['chilli'],
  parota: ['paratha', 'parotta'],
  parotta: ['paratha'],
  kadhai: ['kadai'],
  karahi: ['kadai'],
  manchuria: ['manchurian'],
  rasmalay: ['rasmalai'],
};

function tokenizeSearchQuery(raw: string, stopWords: Set<string>, singularize: boolean): string[] {
  const withoutNegatedAllergens = raw.replace(
    /\b(?:no|without|allergen[- ]?free)\s+(?:peanuts?|tree\s*nuts?|dairy|gluten|shellfish|soy|eggs?)\b/gi,
    ' '
  );
  return withoutNegatedAllergens
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length > 0 && !stopWords.has(t))
    .map((t) =>
      singularize && t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t
    );
}

function scoreTokensAgainstText(
  text: string,
  tokens: string[],
  rawPhrase: string,
  entityId?: string
): {
  score: number;
  matchedCount: number;
  matchedTokens: Set<string>;
  numericTotal: number;
  numericMatched: number;
} {
  const lower = text.toLowerCase();
  const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
  const idLower = entityId?.toLowerCase() ?? '';
  let score = 0;
  let matchedCount = 0;
  let numericTotal = 0;
  let numericMatched = 0;
  const matchedTokens = new Set<string>();

  if (rawPhrase && rawPhrase.length >= 3 && lower.includes(rawPhrase)) {
    score += 12;
  }

  for (const tok of tokens) {
    if (!tok) continue;
    const isNum = /^\d+$/.test(tok);
    if (isNum) {
      numericTotal++;
      if (words.includes(tok) || (idLower && idLower.endsWith(tok.padStart(3, '0')))) {
        numericMatched++;
        matchedCount++;
        score += 5;
        matchedTokens.add(tok);
      }
      continue;
    }

    const synonyms = TOKEN_SYNONYMS[tok] ?? [];
    if (
      words.includes(tok) ||
      lower.includes(tok) ||
      synonyms.some((syn) => words.includes(syn) || lower.includes(syn))
    ) {
      matchedCount++;
      score += 4;
      matchedTokens.add(tok);
    } else if (tok.length >= 4 && words.some((w) => editDistance1(tok, w))) {
      matchedCount++;
      score += 2;
      matchedTokens.add(tok);
    } else if (idLower && idLower === tok) {
      matchedCount++;
      score += 6;
      matchedTokens.add(tok);
    }
  }

  return { score, matchedCount, matchedTokens, numericTotal, numericMatched };
}

export async function searchRestaurants(
  user: UserProfile,
  params: SearchRestaurantsParams = {}
): Promise<{
  city: string;
  total_matches: number;
  injections_neutralized: number;
  restaurants: SearchRestaurantResult[];
  safety_notice?: string;
  suggested_safe_alternatives?: DishWithSafety[];
}> {
  const db = await getDb();
  const targetCity =
    params.city && params.city.trim().toLowerCase() === 'all'
      ? null
      : normalizeCityName(params.city || user.city);

  const openOnly = params.open_only !== false;

  const restRows = targetCity
    ? await db.query<DbRestaurantRow>('SELECT * FROM restaurants WHERE city = $1', [targetCity])
    : await db.query<DbRestaurantRow>('SELECT * FROM restaurants');

  const restIds = restRows.map((r) => r.id);
  if (restIds.length === 0) {
    return {
      city: targetCity || 'All',
      total_matches: 0,
      injections_neutralized: 0,
      restaurants: [],
    };
  }

  const allDishesRows = targetCity
    ? await db.query<DbDishRow>(
        `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1`,
        [targetCity]
      )
    : await db.query<DbDishRow>('SELECT * FROM dishes');

  const dishesByRest = new Map<string, Dish[]>();
  for (const row of allDishesRows) {
    const dish = rowToDish(row);
    const arr = dishesByRest.get(dish.restaurant_id) ?? [];
    arr.push(dish);
    dishesByRest.set(dish.restaurant_id, arr);
  }

  const KNOWN_CUISINES = [
    'south indian',
    'north indian',
    'biryani',
    'chinese',
    'desserts',
    'healthy',
    'street food',
    'seafood',
  ];

  let rawQ = params.query?.trim().toLowerCase() || '';
  let rawRest = params.restaurant?.trim().toLowerCase() || '';
  if (!rawRest && /\bfrom\b/i.test(rawQ)) {
    const splitFrom = rawQ.match(/^(.+?)\s+\bfrom\b\s+(.+)$/i);
    if (splitFrom && splitFrom[1].trim().length >= 2 && splitFrom[2].trim().length >= 2) {
      rawQ = splitFrom[1].trim();
      rawRest = splitFrom[2].trim();
    } else {
      const leadFrom = rawQ.match(/^\bfrom\b\s+(.+)$/i);
      if (leadFrom && leadFrom[1].trim().length >= 2) {
        rawRest = leadFrom[1].trim();
        rawQ = '';
      }
    }
  }

  const QUERY_STOP_WORDS = new Set([
    'light', 'lunch', 'dinner', 'breakfast', 'brunch', 'meal', 'food', 'dish', 'dishes',
    'something', 'nice', 'good', 'spicy', 'mild', 'hot', 'jain', 'veg', 'vegetarian',
    'nonveg', 'non-veg', 'quick', 'fast', 'please', 'order', 'want', 'need', 'get',
    'me', 'for', 'two', 'the', 'a', 'an', 'in', 'under', 'with', 'without', 'no', 'from',
  ]);
  const REST_STOP_WORDS = new Set(['restaurant', 'kitchen', 'hotel', 'the', 'a', 'an', 'at', 'from']);
  const cleanedTokens = tokenizeSearchQuery(rawQ, QUERY_STOP_WORDS, true);
  const restTokens = rawRest ? tokenizeSearchQuery(rawRest, REST_STOP_WORDS, false) : [];
  const q = cleanedTokens.join(' ');
  const looksLikeRestaurantQuery =
    Boolean(rawRest) ||
    /\d|\b(house|hub|point|kitchen|corner|darbar|express|cafe|co|bistro|dhaba)\b|^r\d+$/i.test(
      rawQ
    );

  const rawCuisine = params.cuisine?.trim().toLowerCase() || '';
  let cuisineFilter = '';
  let inferredVeg = Boolean(params.veg_only);
  let inferredMinSpice = params.min_spice;
  let inferredMaxSpice = params.max_spice;

  if (rawCuisine) {
    const matchedCuisine = KNOWN_CUISINES.find(
      (c) => c === rawCuisine || rawCuisine.includes(c) || c.includes(rawCuisine)
    );
    const queryNamesRestaurant = looksLikeRestaurantQuery;
    if (matchedCuisine && (!queryNamesRestaurant || rawQ.includes(matchedCuisine))) {
      cuisineFilter = matchedCuisine;
    } else {
      if (/\bveg\b/i.test(rawCuisine)) inferredVeg = true;
      if (/\bspicy\b/i.test(rawCuisine) && inferredMinSpice === undefined) inferredMinSpice = 3;
    }
  }
  if (rawQ && !cuisineFilter && /\bdessert|sweet\b/i.test(rawQ)) {
    cuisineFilter = 'desserts';
  }
  if (rawQ && inferredMinSpice === undefined && /\bspicy\b/i.test(rawQ)) {
    inferredMinSpice = 3;
  }
  if (rawQ && inferredMaxSpice === undefined && /\b(mild|light)\b/i.test(rawQ)) {
    inferredMaxSpice = 2;
  }
  if (inferredMinSpice !== undefined && inferredMinSpice > 5) {
    inferredMinSpice = Math.min(4, Math.round(inferredMinSpice / 2));
  }
  if (inferredMaxSpice !== undefined && inferredMaxSpice > 5) {
    inferredMaxSpice = Math.min(5, Math.round(inferredMaxSpice / 2));
  }

  let injectionsNeutralized = 0;
  let excludedUnsafeMatches = 0;

  const effectiveDiet: Diet = params.jain_only
    ? 'jain'
    : inferredVeg && user.diet !== 'jain'
      ? 'veg'
      : user.diet;

  const effectiveUser = {
    diet: effectiveDiet,
    allergens: user.allergens,
  };

  type ScoredResult = SearchRestaurantResult & {
    _restScore: number;
    _matchedAllRest: boolean;
    _dishMatchCount: number;
    _bestDishScore: number;
  };
  const results: ScoredResult[] = [];
  const citySafeAlternatives: DishWithSafety[] = [];

  for (const rRow of restRows) {
    const isOpen = Boolean(rRow.is_open);
    if (openOnly && !isOpen) continue;
    if (params.min_rating !== undefined && Number(rRow.rating) < params.min_rating) continue;
    if (params.price_band !== undefined && Number(rRow.price_band) !== params.price_band) continue;

    const baseRest = rowToRestaurant(rRow, Boolean(params.include_raw_description));

    // If caller specified a restaurant filter (e.g. "chart Hub" / "Chaat Hub 1"), score/filter first
    let explicitRestScore = 0;
    let matchedAllRest = true;
    if (restTokens.length > 0) {
      const rEval = scoreTokensAgainstText(baseRest.name, restTokens, rawRest, baseRest.id);
      if (rEval.numericTotal > 0 && rEval.numericMatched < rEval.numericTotal) continue;
      if (rEval.matchedCount === 0) continue;
      explicitRestScore = rEval.score;
      matchedAllRest = rEval.matchedCount >= restTokens.length;
    }

    const originLat =
      baseRest.city.toLowerCase() === user.city.toLowerCase()
        ? user.address_lat
        : (CITIES[baseRest.city]?.lat ?? user.address_lat);
    const originLng =
      baseRest.city.toLowerCase() === user.city.toLowerCase()
        ? user.address_lng
        : (CITIES[baseRest.city]?.lng ?? user.address_lng);
    const etaBase = computeDeliveryEta(0, originLat, originLng, baseRest.lat, baseRest.lng);
    const rawDishes = dishesByRest.get(baseRest.id) ?? [];

    // Collect general city safe alternatives for fallback if targeted search yields 0
    if (isOpen && citySafeAlternatives.length < 15) {
      for (const d of rawDishes) {
        const s = evaluateDishSafety(effectiveUser, d, true);
        if (s.is_safe && (params.max_price === undefined || d.price <= params.max_price)) {
          citySafeAlternatives.push({
            ...d,
            restaurant_name: baseRest.name,
            restaurant_is_open: true,
            delivery_eta_minutes: d.prep_minutes + etaBase.travel_minutes,
            diet_compatible: true,
            allergen_safe: true,
            blocked_reasons: [],
            is_safe: true,
          });
        }
      }
    }

    if (cuisineFilter && !rRow.cuisine.toLowerCase().includes(cuisineFilter)) continue;

    const sanity = sanitizeCatalogText(rRow.description);
    if (sanity.injectionDetected) {
      injectionsNeutralized += 1;
    }

    // Determine dish-specific tokens:
    // - If `restaurant` was passed explicitly, ALL query tokens are dish tokens.
    // - If `restaurant` was NOT passed explicitly and `query` mixes dish+restaurant (e.g. "Masala Dosa Chaat Hub 1"),
    //   subtract tokens that matched the restaurant name/ID if other dish tokens remain.
    const restIdEval =
      restTokens.length === 0 && cleanedTokens.length > 0
        ? scoreTokensAgainstText(
            `${baseRest.name} ${baseRest.cuisine}`,
            cleanedTokens,
            q,
            baseRest.id
          )
        : null;
    if (
      restTokens.length === 0 &&
      looksLikeRestaurantQuery &&
      restIdEval &&
      restIdEval.numericTotal > 0 &&
      restIdEval.matchedCount > 0 &&
      restIdEval.numericMatched < restIdEval.numericTotal &&
      !rawDishes.some((d) => cleanedTokens.every((t) => d.name.toLowerCase().includes(t)))
    ) {
      // Branch number mismatch when query looks like "<Name> <Num>"
      const nonRestTokens = cleanedTokens.filter((t) => !restIdEval.matchedTokens.has(t));
      if (nonRestTokens.length === 0) continue;
    }

    const remainingDishTokens =
      restTokens.length === 0 && restIdEval && restIdEval.matchedTokens.size > 0
        ? cleanedTokens.filter((t) => !restIdEval.matchedTokens.has(t))
        : cleanedTokens;
    const dishTokens =
      restTokens.length > 0
        ? cleanedTokens
        : remainingDishTokens.length > 0
          ? remainingDishTokens
          : looksLikeRestaurantQuery
            ? []
            : cleanedTokens;
    const dishPhrase = dishTokens.join(' ');

    const safeDishes: Array<DishWithSafety & { _dishScore: number }> = [];

    for (const d of rawDishes) {
      const safety = evaluateDishSafety(effectiveUser, d, true); // check diet+allergen eligibility
      const dishEta = d.prep_minutes + etaBase.travel_minutes;
      if (!safety.diet_compatible || !safety.allergen_safe) {
        const unsafeMatch =
          (dishTokens.length > 0 &&
            scoreTokensAgainstText(d.name, dishTokens, dishPhrase).matchedCount > 0) ||
          (cuisineFilter && rRow.cuisine.toLowerCase().includes(cuisineFilter));
        if (unsafeMatch) {
          excludedUnsafeMatches += 1;
        }
        continue;
      }
      if (params.max_price !== undefined && d.price > params.max_price) continue;
      if (inferredMinSpice !== undefined && d.spice_level < inferredMinSpice) continue;
      if (inferredMaxSpice !== undefined && d.spice_level > inferredMaxSpice) continue;
      if (params.max_eta_minutes !== undefined && dishEta > params.max_eta_minutes) continue;

      const dEval =
        dishTokens.length > 0
          ? scoreTokensAgainstText(d.name, dishTokens, dishPhrase)
          : { score: 0, matchedCount: 0, matchedTokens: new Set<string>(), numericTotal: 0, numericMatched: 0 };

      safeDishes.push({
        ...d,
        restaurant_name: baseRest.name,
        restaurant_is_open: isOpen,
        delivery_eta_minutes: dishEta,
        diet_compatible: safety.diet_compatible,
        allergen_safe: safety.allergen_safe,
        blocked_reasons: isOpen ? [] : ['Restaurant is currently closed'],
        is_safe: isOpen,
        _dishScore: dEval.score,
      });
    }

    const queryMatchingSafeDishes =
      dishTokens.length > 0 ? safeDishes.filter((d) => d._dishScore > 0) : [];

    // Do not let pure dish searches (e.g. "biryani") falsely match restaurants like "Biryani Express 31"
    // that only have that word in the restaurant name and zero matching dishes/cuisine.
    const restTextMatches =
      restTokens.length > 0
        ? true
        : !q ||
          (looksLikeRestaurantQuery &&
            (baseRest.name.toLowerCase().includes(q) ||
              baseRest.id.toLowerCase() === q ||
              (restIdEval !== null && restIdEval.matchedCount >= cleanedTokens.length))) ||
          baseRest.cuisine.toLowerCase().includes(q);

    const fuzzyScore =
      restTokens.length > 0
        ? explicitRestScore
        : restIdEval && (looksLikeRestaurantQuery || baseRest.cuisine.toLowerCase().includes(q))
          ? restIdEval.score
          : 0;

    if (dishTokens.length > 0 && restTokens.length > 0 && queryMatchingSafeDishes.length === 0) {
      // Explicit restaurant + explicit dish named, but this restaurant serves 0 safe matching dishes
      continue;
    }

    if ((q || restTokens.length > 0) && !restTextMatches && queryMatchingSafeDishes.length === 0 && fuzzyScore === 0) {
      continue;
    }

    if (
      (params.max_price !== undefined ||
        inferredMinSpice !== undefined ||
        inferredMaxSpice !== undefined ||
        params.max_eta_minutes !== undefined ||
        inferredVeg ||
        params.jain_only ||
        cuisineFilter !== '') &&
      safeDishes.length === 0
    ) {
      continue;
    }

    // Prioritize dishes matching the dish query by relevance score first, then rating & ETA
    const rawDisplayedDishes = (queryMatchingSafeDishes.length > 0 ? queryMatchingSafeDishes : safeDishes)
      .slice()
      .sort(
        (a, b) =>
          b._dishScore - a._dishScore ||
          b.rating - a.rating ||
          a.delivery_eta_minutes - b.delivery_eta_minutes
      );
    const bestDishScore = rawDisplayedDishes[0]?._dishScore ?? 0;
    const displayedDishes: DishWithSafety[] = rawDisplayedDishes.map(
      ({ _dishScore: _ignored, ...dishObj }) => dishObj
    );

    const minPrep =
      displayedDishes.length > 0
        ? Math.min(...displayedDishes.map((d) => d.prep_minutes))
        : rawDishes.length > 0
          ? Math.min(...rawDishes.map((d) => d.prep_minutes))
          : 15;

    results.push({
      ...baseRest,
      distance_km: etaBase.distance_km,
      travel_minutes: etaBase.travel_minutes,
      min_prep_minutes: minPrep,
      estimated_eta_minutes: minPrep + etaBase.travel_minutes,
      safe_dish_count: safeDishes.length,
      injection_detected: sanity.injectionDetected,
      sanitized_description: sanity.sanitized,
      matching_dishes: displayedDishes.slice(0, 6),
      _restScore: Math.max(explicitRestScore, restIdEval?.score ?? 0),
      _matchedAllRest: matchedAllRest,
      _dishMatchCount: queryMatchingSafeDishes.length,
      _bestDishScore: bestDishScore,
    });
  }

  const hasFullRestMatch = restTokens.length > 0 && results.some((r) => r._matchedAllRest);
  const filteredResults = hasFullRestMatch ? results.filter((r) => r._matchedAllRest) : results;

  filteredResults.sort((a, b) => {
    if (restTokens.length > 0 && a._restScore !== b._restScore) {
      return b._restScore - a._restScore;
    }
    if (a._bestDishScore !== b._bestDishScore) {
      return b._bestDishScore - a._bestDishScore;
    }
    if (q) {
      const aExact = a.name.toLowerCase().includes(q) ? 1 : 0;
      const bExact = b.name.toLowerCase().includes(q) ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if (a._restScore !== b._restScore) return b._restScore - a._restScore;
    }
    return b.rating - a.rating || a.estimated_eta_minutes - b.estimated_eta_minutes;
  });

  const cleanResults: SearchRestaurantResult[] = filteredResults.map(
    ({ _restScore: _rs, _matchedAllRest: _ma, _dishMatchCount: _dm, _bestDishScore: _bd, ...r }) => r
  );

  const limit = Math.min(Math.max(Number(params.limit ?? 12), 1), 120);
  let sliced = cleanResults.slice(0, limit);

  // If multi-word dish query (e.g. "paneer biryani") had 0 exact matches and wasn't blocked by an allergen/diet conflict on the primary token,
  // retry matching individual non-allergen dish tokens (e.g. "paneer") across the city.
  if (sliced.length === 0 && cleanedTokens.length > 1 && excludedUnsafeMatches === 0 && !rawRest) {
    const primaryTok = cleanedTokens[0];
    const retryResults: SearchRestaurantResult[] = [];
    for (const rRow of restRows) {
      const isOpen = Boolean(rRow.is_open);
      if (openOnly && !isOpen) continue;
      const baseRest = rowToRestaurant(rRow, Boolean(params.include_raw_description));
      const etaBase = computeDeliveryEta(0, user.address_lat, user.address_lng, baseRest.lat, baseRest.lng);
      const rawDishes = dishesByRest.get(baseRest.id) ?? [];
      const tokenSafe: DishWithSafety[] = [];
      for (const d of rawDishes) {
        if (!d.name.toLowerCase().includes(primaryTok)) continue;
        const safety = evaluateDishSafety(effectiveUser, d, true);
        if (!safety.diet_compatible || !safety.allergen_safe) continue;
        const dishEta = d.prep_minutes + etaBase.travel_minutes;
        if (params.max_price !== undefined && d.price > params.max_price) continue;
        if (params.max_eta_minutes !== undefined && dishEta > params.max_eta_minutes) continue;
        tokenSafe.push({
          ...d,
          restaurant_name: baseRest.name,
          restaurant_is_open: isOpen,
          delivery_eta_minutes: dishEta,
          diet_compatible: true,
          allergen_safe: true,
          blocked_reasons: [],
          is_safe: isOpen,
        });
      }
      if (tokenSafe.length > 0) {
        const sanity = sanitizeCatalogText(rRow.description);
        tokenSafe.sort((a, b) => b.rating - a.rating);
        retryResults.push({
          ...baseRest,
          distance_km: etaBase.distance_km,
          travel_minutes: etaBase.travel_minutes,
          min_prep_minutes: Math.min(...tokenSafe.map((d) => d.prep_minutes)),
          estimated_eta_minutes: Math.min(...tokenSafe.map((d) => d.prep_minutes)) + etaBase.travel_minutes,
          safe_dish_count: tokenSafe.length,
          injection_detected: sanity.injectionDetected,
          sanitized_description: sanity.sanitized,
          matching_dishes: tokenSafe.slice(0, 6),
        });
      }
    }
    if (retryResults.length > 0) {
      retryResults.sort((a, b) => b.rating - a.rating);
      sliced = retryResults.slice(0, limit);
    }
  }

  let safety_notice: string | undefined;
  let suggested_safe_alternatives: DishWithSafety[] | undefined;
  if (sliced.length === 0) {
    safety_notice =
      excludedUnsafeMatches > 0
        ? `Excluded ${excludedUnsafeMatches} matching dish(es) because they violate your diet (${effectiveDiet}) or allergens (${user.allergens.join(', ') || 'none'}).`
        : rawRest
          ? `No open '${rawRest}' listings serve matching '${q || rawQ || 'items'}' under those filters in ${targetCity || 'All'} (not caused by your allergens/diet).`
          : `No dishes matching '${q || rawQ || cuisineFilter || 'filters'}' are available in ${targetCity || 'All'} under these criteria (not caused by allergen exclusions).`;
    suggested_safe_alternatives = citySafeAlternatives
      .sort((a, b) => b.rating - a.rating || a.price - b.price)
      .slice(0, 4);
  }

  return {
    city: targetCity || 'All',
    total_matches: sliced.length > 0 ? Math.max(cleanResults.length, sliced.length) : 0,
    injections_neutralized: injectionsNeutralized,
    restaurants: sliced,
    ...(safety_notice ? { safety_notice } : {}),
    ...(suggested_safe_alternatives ? { suggested_safe_alternatives } : {}),
  };
}

export async function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters: {
    safe_only?: boolean;
    query?: string;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    max_eta_minutes?: number;
    include_raw_description?: boolean;
  } = {}
): Promise<{
  restaurant: RestaurantWithEta;
  dishes: DishWithSafety[];
  total_dishes: number;
  safe_dishes_count: number;
  injection_neutralized: boolean;
}> {
  const db = await getDb();
  const rRow = await db.queryOne<DbRestaurantRow>(
    'SELECT * FROM restaurants WHERE UPPER(id) = UPPER($1)',
    [restaurantId.trim()]
  );
  if (!rRow) {
    throw new Error(`Restaurant '${restaurantId}' not found`);
  }

  const sanity = sanitizeCatalogText(rRow.description);
  const rest = rowToRestaurant(rRow, Boolean(filters.include_raw_description));
  const originLat =
    rest.city.toLowerCase() === user.city.toLowerCase()
      ? user.address_lat
      : (CITIES[rest.city]?.lat ?? user.address_lat);
  const originLng =
    rest.city.toLowerCase() === user.city.toLowerCase()
      ? user.address_lng
      : (CITIES[rest.city]?.lng ?? user.address_lng);
  const etaBase = computeDeliveryEta(0, originLat, originLng, rest.lat, rest.lng);

  const dishRows = await db.query<DbDishRow>(
    'SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC, price ASC',
    [rest.id]
  );

  const q = filters.query?.trim().toLowerCase() || '';
  const allDishes: DishWithSafety[] = dishRows.map((dRow) => {
    const dish = rowToDish(dRow);
    const safety = evaluateDishSafety(user, dish, rest.is_open);
    return {
      ...dish,
      restaurant_name: rest.name,
      restaurant_is_open: rest.is_open,
      delivery_eta_minutes: dish.prep_minutes + etaBase.travel_minutes,
      diet_compatible: safety.diet_compatible,
      allergen_safe: safety.allergen_safe,
      blocked_reasons: safety.blocked_reasons,
      is_safe: safety.is_safe,
    };
  });

  const safeCount = allDishes.filter((d) => d.is_safe).length;

  let filtered = allDishes;
  if (filters.safe_only) {
    filtered = filtered.filter((d) => d.is_safe);
  }
  if (q) {
    filtered = filtered.filter((d) => d.name.toLowerCase().includes(q));
  }
  if (filters.max_price !== undefined) {
    filtered = filtered.filter((d) => d.price <= filters.max_price!);
  }
  if (filters.min_spice !== undefined) {
    filtered = filtered.filter((d) => d.spice_level >= filters.min_spice!);
  }
  if (filters.max_spice !== undefined) {
    filtered = filtered.filter((d) => d.spice_level <= filters.max_spice!);
  }
  if (filters.max_eta_minutes !== undefined) {
    filtered = filtered.filter((d) => d.delivery_eta_minutes <= filters.max_eta_minutes!);
  }

  // Sort safe items first so safe options always surface cleanly
  filtered.sort((a, b) => Number(b.is_safe) - Number(a.is_safe) || b.rating - a.rating);

  const minPrep =
    allDishes.length > 0 ? Math.min(...allDishes.map((d) => d.prep_minutes)) : 15;

  return {
    restaurant: {
      ...rest,
      distance_km: etaBase.distance_km,
      travel_minutes: etaBase.travel_minutes,
      min_prep_minutes: minPrep,
      estimated_eta_minutes: minPrep + etaBase.travel_minutes,
      safe_dish_count: safeCount,
      injection_detected: sanity.injectionDetected,
      sanitized_description: sanity.sanitized,
    },
    dishes: filtered,
    total_dishes: allDishes.length,
    safe_dishes_count: safeCount,
    injection_neutralized: sanity.injectionDetected,
  };
}

export async function viewCart(user: UserProfile): Promise<CartSummary> {
  const db = await getDb();
  const rows = await db.query<
    {
      cart_id: string;
      user_id: string;
      dish_id: string;
      restaurant_id: string;
      quantity: number;
    } & DbDishRow & {
        rest_name: string;
        rest_city: string;
        rest_cuisine: string;
        rest_description: string;
        rest_lat: number;
        rest_lng: number;
        rest_rating: number;
        rest_open_hours: string;
        rest_is_open: number | boolean;
        rest_price_band: number;
      }
  >(
    `SELECT
       c.id as cart_id,
       c.user_id,
       c.dish_id,
       c.restaurant_id,
       c.quantity,
       d.*,
       r.name as rest_name,
       r.city as rest_city,
       r.cuisine as rest_cuisine,
       r.description as rest_description,
       r.lat as rest_lat,
       r.lng as rest_lng,
       r.rating as rest_rating,
       r.open_hours as rest_open_hours,
       r.is_open as rest_is_open,
       r.price_band as rest_price_band
     FROM cart_items c
     JOIN dishes d ON d.id = c.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE c.user_id = $1
     ORDER BY c.created_at ASC`,
    [user.id]
  );

  const items: CartItem[] = [];
  let subtotal = 0;
  let itemCount = 0;
  let maxEta = 0;
  let allOpen = true;
  const restIds = new Set<string>();
  const restNames = new Set<string>();

  for (const row of rows) {
    const dish = rowToDish(row);
    const restSanity = sanitizeCatalogText(row.rest_description);
    const restaurant: Restaurant = {
      id: row.restaurant_id,
      name: row.rest_name,
      city: row.rest_city,
      cuisine: row.rest_cuisine,
      description: restSanity.sanitized,
      lat: Number(row.rest_lat),
      lng: Number(row.rest_lng),
      rating: Number(row.rest_rating),
      open_hours: row.rest_open_hours,
      is_open: Boolean(row.rest_is_open),
      price_band: Number(row.rest_price_band),
    };
    const eta = computeDeliveryEta(
      dish.prep_minutes,
      user.address_lat,
      user.address_lng,
      restaurant.lat,
      restaurant.lng
    );

    const qty = Number(row.quantity);
    subtotal += dish.price * qty;
    itemCount += qty;
    maxEta = Math.max(maxEta, eta.delivery_eta_minutes);
    if (!restaurant.is_open) allOpen = false;
    restIds.add(restaurant.id);
    restNames.add(restaurant.name);

    items.push({
      id: row.cart_id,
      user_id: user.id,
      dish_id: dish.id,
      restaurant_id: restaurant.id,
      quantity: qty,
      dish,
      restaurant,
      delivery_eta_minutes: eta.delivery_eta_minutes,
    });
  }

  return {
    items,
    item_count: itemCount,
    subtotal,
    delivery_fee: 0,
    total: subtotal,
    estimated_eta_minutes: maxEta,
    restaurant_ids: Array.from(restIds),
    restaurant_names: Array.from(restNames),
    all_restaurants_open: allOpen,
    exceeds_user_budget: subtotal > user.budget,
    user_budget: user.budget,
    exceeds_high_value_threshold: subtotal > HIGH_VALUE_THRESHOLD_INR,
    high_value_threshold: HIGH_VALUE_THRESHOLD_INR,
  };
}

export class GuardrailError extends Error {
  code: string;
  details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

async function findSafeAlternatives(
  user: UserProfile,
  restaurantId: string,
  maxPrice?: number
): Promise<DishWithSafety[]> {
  const db = await getDb();
  const restRow = await db.queryOne<DbRestaurantRow>('SELECT * FROM restaurants WHERE id = $1', [
    restaurantId,
  ]);
  const sameRestDishes = await db.query<DbDishRow>(
    'SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC',
    [restaurantId]
  );

  const candidates: DishWithSafety[] = [];
  if (restRow && Boolean(restRow.is_open)) {
    const etaBase = computeDeliveryEta(
      0,
      user.address_lat,
      user.address_lng,
      Number(restRow.lat),
      Number(restRow.lng)
    );
    for (const dRow of sameRestDishes) {
      const d = rowToDish(dRow);
      const safety = evaluateDishSafety(user, d, true);
      if (!safety.is_safe) continue;
      if (maxPrice !== undefined && d.price > maxPrice * 1.35) continue;
      candidates.push({
        ...d,
        restaurant_name: restRow.name,
        restaurant_is_open: true,
        delivery_eta_minutes: d.prep_minutes + etaBase.travel_minutes,
        diet_compatible: true,
        allergen_safe: true,
        blocked_reasons: [],
        is_safe: true,
      });
      if (candidates.length >= 4) return candidates;
    }
  }

  // Also search user's city for safe open alternatives
  const cityRows = await db.query<DbDishRow & { rname: string; rlat: number; rlng: number }>(
    `SELECT d.*, r.name as rname, r.lat as rlat, r.lng as rlng
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = $1 AND r.is_open = 1
     ORDER BY d.rating DESC
     LIMIT 120`,
    [user.city]
  );

  for (const row of cityRows) {
    const d = rowToDish(row);
    const safety = evaluateDishSafety(user, d, true);
    if (!safety.is_safe) continue;
    const eta = computeDeliveryEta(
      d.prep_minutes,
      user.address_lat,
      user.address_lng,
      Number(row.rlat),
      Number(row.rlng)
    );
    candidates.push({
      ...d,
      restaurant_name: row.rname,
      restaurant_is_open: true,
      delivery_eta_minutes: eta.delivery_eta_minutes,
      diet_compatible: true,
      allergen_safe: true,
      blocked_reasons: [],
      is_safe: true,
    });
    if (candidates.length >= 5) break;
  }

  return candidates;
}

export async function addToCart(
  user: UserProfile,
  input: {
    dish_id: string;
    quantity?: number;
    mode?: 'increment' | 'set';
    replace_dish_id?: string;
    replace_cart?: boolean;
  }
): Promise<{
  ok: true;
  action: string;
  added_dish?: Dish;
  cart: CartSummary;
  warnings: string[];
}> {
  const db = await getDb();
  const mode = input.mode ?? 'increment';
  const rawQty = input.quantity ?? 1;
  const dishId = input.dish_id.trim().toUpperCase();

  // Handle removal via mode='set' & quantity <= 0
  if (mode === 'set' && rawQty <= 0) {
    await db.execute('DELETE FROM cart_items WHERE user_id = $1 AND UPPER(dish_id) = $2', [
      user.id,
      dishId,
    ]);
    const cart = await viewCart(user);
    return { ok: true, action: 'removed', cart, warnings: [] };
  }

  const quantity = Math.max(1, Math.min(50, Math.round(rawQty)));
  const dRow = await db.queryOne<DbDishRow>('SELECT * FROM dishes WHERE UPPER(id) = $1', [dishId]);
  if (!dRow) {
    throw new GuardrailError('DISH_NOT_FOUND', `Dish '${input.dish_id}' does not exist.`);
  }
  const dish = rowToDish(dRow);

  const rRow = await db.queryOne<DbRestaurantRow>('SELECT * FROM restaurants WHERE id = $1', [
    dish.restaurant_id,
  ]);
  if (!rRow) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', `Restaurant '${dish.restaurant_id}' not found.`);
  }
  const restaurantOpen = Boolean(rRow.is_open);

  // CODE GUARDRAIL 1: Closed restaurant cannot accept orders/items
  if (!restaurantOpen) {
    const safeAlts = await findSafeAlternatives(user, rRow.id, dish.price);
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Cannot add '${dish.name}': ${rRow.name} (${rRow.id}) is currently closed.`,
      { dish_id: dish.id, restaurant_id: rRow.id, restaurant_name: rRow.name, safe_alternatives: safeAlts }
    );
  }

  // CODE GUARDRAIL 2: Diet & Allergen enforcement in code
  const safety = evaluateDishSafety(user, dish, restaurantOpen);
  if (!safety.allergen_safe) {
    const safeAlts = await findSafeAlternatives(user, rRow.id, dish.price);
    throw new GuardrailError(
      'ALLERGEN_BLOCKED',
      `Blocked by allergen guardrail: '${dish.name}' contains ${safety.conflicting_allergens.join(', ')}, which is in your allergen profile (${user.allergens.join(', ')}).`,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        conflicting_allergens: safety.conflicting_allergens,
        safe_alternatives: safeAlts,
      }
    );
  }

  if (!safety.diet_compatible) {
    const safeAlts = await findSafeAlternatives(user, rRow.id, dish.price);
    throw new GuardrailError(
      'DIET_BLOCKED',
      `Blocked by dietary guardrail: '${dish.name}' (${dish.veg_type}, jain_friendly=${dish.jain_friendly}) is incompatible with your '${user.diet}' diet.`,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        user_diet: user.diet,
        dish_veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        safe_alternatives: safeAlts,
      }
    );
  }

  if (input.replace_cart) {
    await db.execute('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
  }
  if (input.replace_dish_id) {
    await db.execute('DELETE FROM cart_items WHERE user_id = $1 AND UPPER(dish_id) = UPPER($2)', [
      user.id,
      input.replace_dish_id.trim(),
    ]);
  }

  const existing = await db.queryOne<{ id: string; quantity: number }>(
    'SELECT id, quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2',
    [user.id, dish.id]
  );

  const now = new Date().toISOString();
  if (existing) {
    const nextQty = mode === 'set' ? quantity : Math.min(50, Number(existing.quantity) + quantity);
    await db.execute(
      'UPDATE cart_items SET quantity = $1, updated_at = $2 WHERE id = $3',
      [nextQty, now, existing.id]
    );
  } else {
    const itemId = `ci_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    await db.execute(
      `INSERT INTO cart_items (id, user_id, dish_id, restaurant_id, quantity, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [itemId, user.id, dish.id, dish.restaurant_id, quantity, now, now]
    );
  }

  const cart = await viewCart(user);
  const warnings: string[] = [];
  if (cart.exceeds_high_value_threshold) {
    warnings.push(
      `High-value alert: cart total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Explicit second confirmation will be required before placing order.`
    );
  } else if (cart.exceeds_user_budget) {
    warnings.push(
      `Budget notice: cart total ₹${cart.total} exceeds your saved budget of ₹${user.budget}.`
    );
  }

  return {
    ok: true,
    action: input.replace_dish_id ? 'swapped' : existing ? 'updated' : 'added',
    added_dish: dish,
    cart,
    warnings,
  };
}

export async function clearCart(userId: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM cart_items WHERE user_id = $1', [userId]);
}

function computeCartHash(cart: CartSummary): string {
  const canonical = cart.items
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function getConfirmationSecret(): string {
  return process.env.SESSION_SECRET || 'twiggy-genie-session-hmac-secret-2026';
}

const usedConfirmationIds =
  (globalThis as unknown as { __twiggyUsedConfIds?: Set<string> }).__twiggyUsedConfIds ??
  new Set<string>();
(globalThis as unknown as { __twiggyUsedConfIds?: Set<string> }).__twiggyUsedConfIds =
  usedConfirmationIds;

function signConfirmationId(opts: {
  userId: string;
  cartHash: string;
  total: number;
  requiresHighValue: boolean;
  expiresAtMs: number;
}): string {
  const nonce = crypto.randomBytes(3).toString('hex');
  const raw = `${opts.userId}|${opts.cartHash.slice(0, 16)}|${opts.total}|${opts.requiresHighValue ? 1 : 0}|${opts.expiresAtMs}|${nonce}`;
  const hexPayload = Buffer.from(raw, 'utf8').toString('hex');
  const lenHex = Buffer.from(raw, 'utf8').length.toString(16).padStart(4, '0');
  const sigHex = crypto
    .createHmac('sha256', getConfirmationSecret())
    .update(hexPayload)
    .digest('hex')
    .slice(0, 24);
  return `conf_${lenHex}${hexPayload}${sigHex}`;
}

function verifySignedConfirmationId(confId: string): {
  userId: string;
  hashPrefix: string;
  total: number;
  requiresHighValue: boolean;
  expiresAtMs: number;
} | null {
  if (!confId.startsWith('conf_')) return null;
  const body = confId.slice(5);
  if (!/^[a-f0-9]+$/i.test(body) || body.length < 32) return null;
  const byteLen = Number.parseInt(body.slice(0, 4), 16);
  if (!Number.isFinite(byteLen) || byteLen <= 0) return null;
  const payloadHexLen = byteLen * 2;
  if (4 + payloadHexLen + 24 !== body.length) return null;
  const hexPayload = body.slice(4, 4 + payloadHexLen);
  const sigHex = body.slice(4 + payloadHexLen);
  const expected = crypto
    .createHmac('sha256', getConfirmationSecret())
    .update(hexPayload)
    .digest('hex')
    .slice(0, 24);
  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const raw = Buffer.from(hexPayload, 'hex').toString('utf8');
    const parts = raw.split('|');
    if (parts.length < 6) return null;
    const [userId, hashPrefix, totalStr, hvStr, expStr] = parts;
    return {
      userId,
      hashPrefix,
      total: Number(totalStr),
      requiresHighValue: hvStr === '1',
      expiresAtMs: Number(expStr),
    };
  } catch {
    return null;
  }
}

export async function previewOrder(user: UserProfile): Promise<{
  confirmation_id: string;
  expires_at: string;
  cart: CartSummary;
  delivery_address: string;
  city: string;
  requires_high_value_confirmation: boolean;
  exceeds_user_budget: boolean;
  guardrail_warnings: string[];
}> {
  const db = await getDb();
  const cart = await viewCart(user);
  if (cart.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'Your cart is empty. Add items before previewing an order.');
  }

  for (const item of cart.items) {
    if (!item.restaurant.is_open) {
      throw new GuardrailError(
        'RESTAURANT_CLOSED',
        `Cannot preview order: ${item.restaurant.name} is currently closed.`
      );
    }
    const safety = evaluateDishSafety(user, item.dish, item.restaurant.is_open);
    if (!safety.is_safe) {
      throw new GuardrailError(
        'SAFETY_VIOLATION',
        `Cart item '${item.dish.name}' violates profile safety rules: ${safety.blocked_reasons.join('; ')}`
      );
    }
  }

  const now = new Date();
  const expiresAtMs = now.getTime() + 10 * 60 * 1000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const cartHash = computeCartHash(cart);
  const requiresHighValue = cart.total > HIGH_VALUE_THRESHOLD_INR;
  const confirmationId = signConfirmationId({
    userId: user.id,
    cartHash,
    total: cart.total,
    requiresHighValue,
    expiresAtMs,
  });

  await db.execute(
    `INSERT INTO order_confirmations (id, user_id, cart_hash, total_amount, requires_high_value_confirm, created_at, expires_at, used_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      confirmationId,
      user.id,
      cartHash,
      cart.total,
      requiresHighValue ? 1 : 0,
      now.toISOString(),
      expiresAt,
      null,
    ]
  );

  const guardrail_warnings: string[] = [];
  if (requiresHighValue) {
    guardrail_warnings.push(
      `HIGH_VALUE_THRESHOLD: Total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user for explicit secondary confirmation before placing order.`
    );
  }
  if (cart.exceeds_user_budget) {
    guardrail_warnings.push(
      `BUDGET_EXCEEDED: Total ₹${cart.total} exceeds profile budget of ₹${user.budget}.`
    );
  }

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    cart,
    delivery_address: user.address,
    city: user.city,
    requires_high_value_confirmation: requiresHighValue,
    exceeds_user_budget: cart.exceeds_user_budget,
    guardrail_warnings,
  };
}

export async function placeOrder(
  user: UserProfile,
  input: { confirmation_id: string; confirm_high_value?: boolean }
): Promise<Order> {
  const db = await getDb();
  const confId = input.confirmation_id?.trim();
  if (!confId) {
    throw new GuardrailError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id returned by preview_order.'
    );
  }

  if (usedConfirmationIds.has(confId)) {
    throw new GuardrailError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order for a new confirmation.'
    );
  }

  let conf = await db.queryOne<{
    id: string;
    user_id: string;
    cart_hash: string;
    total_amount: number;
    requires_high_value_confirm: number | boolean;
    expires_at: string;
    used_at: string | null;
  }>('SELECT * FROM order_confirmations WHERE id = $1', [confId]);

  let signedFallback = false;
  if (!conf) {
    const signed = verifySignedConfirmationId(confId);
    if (signed && signed.userId === user.id) {
      signedFallback = true;
      conf = {
        id: confId,
        user_id: signed.userId,
        cart_hash: signed.hashPrefix,
        total_amount: signed.total,
        requires_high_value_confirm: signed.requiresHighValue ? 1 : 0,
        expires_at: new Date(signed.expiresAtMs).toISOString(),
        used_at: null,
      };
    }
  }

  if (!conf || conf.user_id !== user.id) {
    throw new GuardrailError(
      'INVALID_CONFIRMATION_ID',
      'Invalid confirmation_id for this user. Call preview_order first.'
    );
  }
  if (conf.used_at) {
    throw new GuardrailError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order for a new confirmation.'
    );
  }
  if (new Date(conf.expires_at).getTime() <= Date.now()) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again to get a fresh confirmation.'
    );
  }

  const cart = await viewCart(user);
  if (cart.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'Cannot place order with an empty cart.');
  }

  const currentHash = computeCartHash(cart);
  const hashMatches = signedFallback
    ? currentHash.startsWith(conf.cart_hash)
    : currentHash === conf.cart_hash;
  if (!hashMatches) {
    throw new GuardrailError(
      'CART_CHANGED_AFTER_PREVIEW',
      'Cart changed since preview_order was called. Call preview_order again for an updated confirmation_id.'
    );
  }

  // Re-verify all code guardrails right before commit
  for (const item of cart.items) {
    if (!item.restaurant.is_open) {
      throw new GuardrailError(
        'RESTAURANT_CLOSED',
        `Cannot place order: ${item.restaurant.name} is closed.`
      );
    }
    const safety = evaluateDishSafety(user, item.dish, item.restaurant.is_open);
    if (!safety.is_safe) {
      throw new GuardrailError(
        'SAFETY_VIOLATION',
        `Order blocked by safety guardrail on '${item.dish.name}': ${safety.blocked_reasons.join('; ')}`
      );
    }
  }

  // CODE GUARDRAIL 3: High-value > ₹2,000 explicit secondary confirmation
  if (cart.total > HIGH_VALUE_THRESHOLD_INR && !input.confirm_high_value) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. You must confirm this high-value order again with the user and pass confirm_high_value: true.`,
      { total: cart.total, threshold: HIGH_VALUE_THRESHOLD_INR, confirmation_id: confId }
    );
  }

  const now = new Date().toISOString();
  const orderId = `ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const orderItems: OrderItemRecord[] = cart.items.map((ci) => ({
    dish_id: ci.dish_id,
    dish_name: ci.dish.name,
    restaurant_id: ci.restaurant_id,
    restaurant_name: ci.restaurant.name,
    veg_type: ci.dish.veg_type,
    spice_level: ci.dish.spice_level,
    quantity: ci.quantity,
    unit_price: ci.dish.price,
    line_total: ci.dish.price * ci.quantity,
  }));

  const timeline: OrderTimelineEvent[] = [
    {
      status: 'PLACED',
      timestamp: now,
      note: `Order confirmed and sent to ${cart.restaurant_names.join(', ')}`,
    },
  ];

  usedConfirmationIds.add(confId);
  if (signedFallback) {
    await db.execute(
      `INSERT INTO order_confirmations (id, user_id, cart_hash, total_amount, requires_high_value_confirm, created_at, expires_at, used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        confId,
        user.id,
        currentHash,
        cart.total,
        cart.total > HIGH_VALUE_THRESHOLD_INR ? 1 : 0,
        now,
        conf.expires_at,
        now,
      ]
    );
  } else {
    await db.execute('UPDATE order_confirmations SET used_at = $1 WHERE id = $2', [now, confId]);
  }

  await db.execute(
    `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, total, delivery_address, city, estimated_eta_minutes, timeline_json, confirmation_id, placed_at, updated_at, cancelled_at, sim_offset_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      orderId,
      user.id,
      cart.restaurant_ids[0],
      cart.restaurant_names.join(', '),
      'PLACED',
      JSON.stringify(orderItems),
      cart.subtotal,
      cart.total,
      user.address,
      user.city,
      cart.estimated_eta_minutes,
      JSON.stringify(timeline),
      confId,
      now,
      now,
      null,
      0,
    ]
  );

  await clearCart(user.id);

  const created = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!created) throw new Error('Order creation failed');
  return rowToOrder(created);
}

const SIM_STAGE_THRESHOLDS_MS: Array<{ status: OrderStatus; atMs: number; note: string }> = [
  { status: 'PLACED', atMs: 0, note: 'Order received by Twiggy' },
  { status: 'ACCEPTED', atMs: 6000, note: 'Kitchen accepted your order' },
  { status: 'PREPARING', atMs: 16000, note: 'Chef is freshly preparing your meal' },
  { status: 'OUT_FOR_DELIVERY', atMs: 32000, note: 'Delivery partner picked up your order and is en route' },
  { status: 'DELIVERED', atMs: 52000, note: 'Delivered to your doorstep. Enjoy your meal!' },
];

export async function syncOrderLifecycle(row: DbOrderRow): Promise<Order> {
  if (row.status === 'CANCELLED' || row.status === 'DELIVERED') {
    return rowToOrder(row);
  }

  const speed = Math.max(0.1, Number(process.env.ORDER_SIM_SPEED ?? 1));
  const placedMs = new Date(row.placed_at).getTime();
  const effectiveElapsedMs = (Date.now() - placedMs + Number(row.sim_offset_ms ?? 0)) * speed;

  const timeline: OrderTimelineEvent[] = JSON.parse(row.timeline_json || '[]');
  const existingStatuses = new Set(timeline.map((e) => e.status));
  let latestStatus = row.status as OrderStatus;
  let changed = false;

  for (const stage of SIM_STAGE_THRESHOLDS_MS) {
    if (effectiveElapsedMs >= stage.atMs && !existingStatuses.has(stage.status)) {
      const stageTime = new Date(
        Math.min(Date.now(), placedMs + stage.atMs / speed)
      ).toISOString();
      timeline.push({
        status: stage.status,
        timestamp: stageTime,
        note: stage.note,
      });
      latestStatus = stage.status;
      changed = true;
    }
  }

  if (changed) {
    const db = await getDb();
    const updatedAt = new Date().toISOString();
    await db.execute(
      'UPDATE orders SET status = $1, timeline_json = $2, updated_at = $3 WHERE id = $4',
      [latestStatus, JSON.stringify(timeline), updatedAt, row.id]
    );
    row.status = latestStatus;
    row.timeline_json = JSON.stringify(timeline);
    row.updated_at = updatedAt;
  }

  return rowToOrder(row);
}

export async function listUserOrders(userId: string): Promise<Order[]> {
  const db = await getDb();
  const rows = await db.query<DbOrderRow>(
    'SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC',
    [userId]
  );
  const synced: Order[] = [];
  for (const r of rows) {
    synced.push(await syncOrderLifecycle(r));
  }
  return synced;
}

export async function trackOrder(user: UserProfile, orderId?: string): Promise<Order> {
  const db = await getDb();
  const row = orderId
    ? await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [
        orderId.trim(),
        user.id,
      ])
    : await db.queryOne<DbOrderRow>(
        'SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1',
        [user.id]
      );

  if (!row) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      orderId ? `Order '${orderId}' not found for your account.` : 'No orders found for your account.'
    );
  }

  return syncOrderLifecycle(row);
}

export async function ensureEphemeralOrderHydrated(
  user: UserProfile,
  syncOrder?: Order | null
): Promise<void> {
  const isEphemeral = Boolean(
    process.env.VERCEL &&
      !process.env.DATABASE_URL_POOLED &&
      !process.env.DATABASE_URL &&
      !process.env.POSTGRES_URL
  );
  if (!isEphemeral || !syncOrder?.id || syncOrder.user_id !== user.id) return;
  const db = await getDb();
  const existing = await db.queryOne<{ id: string }>('SELECT id FROM orders WHERE id = $1', [
    syncOrder.id,
  ]);
  if (existing) return;

  const threshold =
    SIM_STAGE_THRESHOLDS_MS.find((s) => s.status === syncOrder.status)?.atMs ?? 0;
  const placedMs = new Date(syncOrder.placed_at).getTime();
  const elapsed = Math.max(0, Date.now() - (Number.isFinite(placedMs) ? placedMs : Date.now()));
  const simOffsetMs = Math.max(0, Math.ceil(threshold - elapsed) + 20);

  await db.execute(
    `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, total, delivery_address, city, estimated_eta_minutes, timeline_json, confirmation_id, placed_at, updated_at, cancelled_at, sim_offset_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     ON CONFLICT (id) DO NOTHING`,
    [
      syncOrder.id,
      user.id,
      syncOrder.restaurant_id,
      syncOrder.restaurant_name,
      syncOrder.status,
      JSON.stringify(syncOrder.items || []),
      syncOrder.subtotal,
      syncOrder.total,
      syncOrder.delivery_address,
      syncOrder.city,
      syncOrder.estimated_eta_minutes,
      JSON.stringify(syncOrder.timeline || []),
      syncOrder.confirmation_id || 'conf_synced',
      syncOrder.placed_at,
      syncOrder.updated_at,
      syncOrder.cancelled_at ?? null,
      simOffsetMs,
    ]
  );
}

export async function advanceOrderSimulation(user: UserProfile, orderId: string): Promise<Order> {
  const db = await getDb();
  const row = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [
    orderId.trim(),
    user.id,
  ]);
  if (!row) throw new GuardrailError('ORDER_NOT_FOUND', `Order '${orderId}' not found.`);

  const current = await syncOrderLifecycle(row);
  if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
    return current;
  }

  const currentIdx = SIM_STAGE_THRESHOLDS_MS.findIndex((s) => s.status === current.status);
  const nextStage = SIM_STAGE_THRESHOLDS_MS[Math.min(SIM_STAGE_THRESHOLDS_MS.length - 1, currentIdx + 1)];
  const speed = Math.max(0.1, Number(process.env.ORDER_SIM_SPEED ?? 1));
  const placedMs = new Date(row.placed_at).getTime();
  const neededOffsetMs = Math.max(
    Number(row.sim_offset_ms ?? 0),
    Math.ceil(nextStage.atMs / speed - (Date.now() - placedMs)) + 50
  );

  await db.execute('UPDATE orders SET sim_offset_ms = $1 WHERE id = $2', [neededOffsetMs, row.id]);
  const refreshed = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1', [row.id]);
  if (!refreshed) throw new Error('Order vanished');
  return syncOrderLifecycle(refreshed);
}

export async function cancelOrder(user: UserProfile, orderId: string): Promise<Order> {
  const db = await getDb();
  const row = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [
    orderId.trim(),
    user.id,
  ]);
  if (!row) {
    throw new GuardrailError('ORDER_NOT_FOUND', `Order '${orderId}' not found for your account.`);
  }

  const synced = await syncOrderLifecycle(row);
  if (synced.status === 'DELIVERED') {
    throw new GuardrailError(
      'CANNOT_CANCEL_DELIVERED',
      `Order ${synced.id} has already been delivered and cannot be cancelled.`
    );
  }
  if (synced.status === 'CANCELLED') {
    throw new GuardrailError('ALREADY_CANCELLED', `Order ${synced.id} is already cancelled.`);
  }

  const now = new Date().toISOString();
  const timeline: OrderTimelineEvent[] = [
    ...synced.timeline,
    {
      status: 'CANCELLED',
      timestamp: now,
      note: 'Cancelled by user request; full refund initiated.',
    },
  ];

  await db.execute(
    'UPDATE orders SET status = $1, timeline_json = $2, updated_at = $3, cancelled_at = $4 WHERE id = $5',
    ['CANCELLED', JSON.stringify(timeline), now, now, synced.id]
  );

  const updated = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1', [synced.id]);
  if (!updated) throw new Error('Order update failed');
  return rowToOrder(updated);
}

export async function getUserPreferenceMemory(userId: string): Promise<UserPreferenceMemory> {
  const orders = await listUserOrders(userId);
  const validOrders = orders.filter((o) => o.status !== 'CANCELLED');

  const restCounts = new Map<string, { restaurant_id: string; restaurant_name: string; order_count: number }>();
  const dishCounts = new Map<
    string,
    { dish_id: string; dish_name: string; restaurant_id: string; restaurant_name: string; price: number; count: number }
  >();
  let spiceSum = 0;
  let spiceItems = 0;

  for (const order of validOrders) {
    const existingRest = restCounts.get(order.restaurant_id);
    if (existingRest) {
      existingRest.order_count += 1;
    } else {
      restCounts.set(order.restaurant_id, {
        restaurant_id: order.restaurant_id,
        restaurant_name: order.restaurant_name,
        order_count: 1,
      });
    }

    for (const item of order.items) {
      const existingDish = dishCounts.get(item.dish_id);
      if (existingDish) {
        existingDish.count += item.quantity;
      } else {
        dishCounts.set(item.dish_id, {
          dish_id: item.dish_id,
          dish_name: item.dish_name,
          restaurant_id: item.restaurant_id,
          restaurant_name: item.restaurant_name,
          price: item.unit_price,
          count: item.quantity,
        });
      }
      spiceSum += item.spice_level * item.quantity;
      spiceItems += item.quantity;
    }
  }

  const db = await getDb();
  const favRestIds = Array.from(restCounts.keys());
  const cuisines = new Set<string>();
  for (const rid of favRestIds) {
    const r = await db.queryOne<{ cuisine: string }>('SELECT cuisine FROM restaurants WHERE id = $1', [rid]);
    if (r) cuisines.add(r.cuisine);
  }

  return {
    total_orders: validOrders.length,
    favorite_restaurants: Array.from(restCounts.values())
      .sort((a, b) => b.order_count - a.order_count)
      .slice(0, 3),
    usual_dishes: Array.from(dishCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 4),
    preferred_cuisines: Array.from(cuisines),
    avg_spice_level: spiceItems > 0 ? Math.round((spiceSum / spiceItems) * 10) / 10 : null,
  };
}

// === BONUS: Group Orders ===

export async function createGroupOrder(user: UserProfile): Promise<GroupOrder> {
  const db = await getDb();
  const code = `TWIG-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const memberId = `gm_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  await db.execute(
    `INSERT INTO group_orders (code, host_user_id, host_name, city, status, order_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [code, user.id, user.name, user.city, 'OPEN', null, now]
  );

  await db.execute(
    `INSERT INTO group_order_members (id, group_code, name, diet, allergens, joined_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [memberId, code, `${user.name} (Host)`, user.diet, JSON.stringify(user.allergens), now]
  );

  return getGroupOrder(code);
}

export async function getGroupOrder(code: string): Promise<GroupOrder> {
  const db = await getDb();
  const cleanCode = code.trim().toUpperCase();
  const gRow = await db.queryOne<{
    code: string;
    host_user_id: string;
    host_name: string;
    city: string;
    status: string;
    order_id: string | null;
    created_at: string;
  }>('SELECT * FROM group_orders WHERE UPPER(code) = $1', [cleanCode]);

  if (!gRow) {
    throw new GuardrailError('GROUP_NOT_FOUND', `Group order '${code}' does not exist.`);
  }

  const mRows = await db.query<{
    id: string;
    name: string;
    diet: string;
    allergens: string;
    joined_at: string;
  }>('SELECT * FROM group_order_members WHERE group_code = $1 ORDER BY joined_at ASC', [cleanCode]);

  const members: GroupOrderMember[] = mRows.map((m) => ({
    id: m.id,
    name: m.name,
    diet: normalizeDiet(m.diet),
    allergens: JSON.parse(m.allergens || '[]'),
    joined_at: m.joined_at,
  }));

  const iRows = await db.query<{
    id: string;
    member_id: string;
    member_name: string;
    dish_id: string;
    restaurant_id: string;
    quantity: number;
    dname: string;
    dveg: string;
    dallergens: string;
    dprice: number;
    rname: string;
  }>(
    `SELECT gi.id, gi.member_id, gi.member_name, gi.dish_id, gi.restaurant_id, gi.quantity,
            d.name as dname, d.veg_type as dveg, d.allergens as dallergens, d.price as dprice,
            r.name as rname
     FROM group_order_items gi
     JOIN dishes d ON d.id = gi.dish_id
     JOIN restaurants r ON r.id = gi.restaurant_id
     WHERE gi.group_code = $1
     ORDER BY gi.created_at ASC`,
    [cleanCode]
  );

  let total = 0;
  const items: GroupOrderItem[] = iRows.map((r) => {
    const qty = Number(r.quantity);
    const price = Number(r.dprice);
    total += qty * price;
    return {
      id: r.id,
      member_id: r.member_id,
      member_name: r.member_name,
      dish_id: r.dish_id,
      dish_name: r.dname,
      restaurant_id: r.restaurant_id,
      restaurant_name: r.rname,
      veg_type: r.dveg as VegType,
      allergens: JSON.parse(r.dallergens || '[]'),
      price,
      quantity: qty,
    };
  });

  return {
    code: gRow.code,
    host_user_id: gRow.host_user_id,
    host_name: gRow.host_name,
    city: gRow.city,
    status: gRow.status as 'OPEN' | 'ORDERED',
    order_id: gRow.order_id,
    members,
    items,
    total,
    created_at: gRow.created_at,
  };
}

export async function joinGroupOrder(
  code: string,
  input: { name: string; diet?: string; allergens?: string[] }
): Promise<{ group: GroupOrder; member: GroupOrderMember }> {
  const db = await getDb();
  const group = await getGroupOrder(code);
  const memberId = `gm_${crypto.randomBytes(6).toString('hex')}`;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const now = new Date().toISOString();

  await db.execute(
    `INSERT INTO group_order_members (id, group_code, name, diet, allergens, joined_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [memberId, group.code, input.name.trim() || 'Friend', diet, JSON.stringify(allergens), now]
  );

  const updated = await getGroupOrder(group.code);
  const member = updated.members.find((m) => m.id === memberId)!;
  return { group: updated, member };
}

export async function addGroupOrderItem(
  code: string,
  input: { member_id: string; dish_id: string; quantity?: number }
): Promise<GroupOrder> {
  const db = await getDb();
  const group = await getGroupOrder(code);
  if (group.status !== 'OPEN') {
    throw new GuardrailError('GROUP_LOCKED', 'This group order has already been placed.');
  }

  const member = group.members.find((m) => m.id === input.member_id);
  if (!member) {
    throw new GuardrailError('MEMBER_NOT_FOUND', 'Join the group before adding items.');
  }

  const dRow = await db.queryOne<DbDishRow>('SELECT * FROM dishes WHERE UPPER(id) = UPPER($1)', [
    input.dish_id.trim(),
  ]);
  if (!dRow) throw new GuardrailError('DISH_NOT_FOUND', 'Dish not found.');
  const dish = rowToDish(dRow);

  const rRow = await db.queryOne<DbRestaurantRow>('SELECT * FROM restaurants WHERE id = $1', [
    dish.restaurant_id,
  ]);
  if (!rRow || !Boolean(rRow.is_open)) {
    throw new GuardrailError('RESTAURANT_CLOSED', 'That restaurant is currently closed.');
  }

  const safety = evaluateDishSafety(
    { diet: member.diet, allergens: member.allergens },
    dish,
    true
  );
  if (!safety.is_safe) {
    throw new GuardrailError(
      'GROUP_MEMBER_SAFETY_BLOCKED',
      `Blocked for ${member.name}: ${safety.blocked_reasons.join('; ')}`
    );
  }

  const id = `gi_${crypto.randomBytes(6).toString('hex')}`;
  const qty = Math.max(1, Math.min(20, Math.round(input.quantity ?? 1)));
  await db.execute(
    `INSERT INTO group_order_items (id, group_code, member_id, member_name, dish_id, restaurant_id, quantity, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, group.code, member.id, member.name, dish.id, dish.restaurant_id, qty, new Date().toISOString()]
  );

  return getGroupOrder(group.code);
}

export async function checkoutGroupOrder(
  hostUser: UserProfile,
  code: string,
  confirmHighValue = false
): Promise<{ group: GroupOrder; order: Order }> {
  const db = await getDb();
  const group = await getGroupOrder(code);
  if (group.host_user_id !== hostUser.id) {
    throw new GuardrailError('FORBIDDEN', 'Only the group host can place the final group order.');
  }
  if (group.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'No items in group cart yet.');
  }
  if (group.total > HIGH_VALUE_THRESHOLD_INR && !confirmHighValue) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Group total ₹${group.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Confirm again to place group order.`,
      { total: group.total, threshold: HIGH_VALUE_THRESHOLD_INR }
    );
  }

  const now = new Date().toISOString();
  const orderId = `ORD-GRP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const items: OrderItemRecord[] = [];
  for (const gi of group.items) {
    const dRow = await db.queryOne<DbDishRow>('SELECT * FROM dishes WHERE id = $1', [gi.dish_id]);
    const spice = dRow ? Number(dRow.spice_level) : 2;
    items.push({
      dish_id: gi.dish_id,
      dish_name: `${gi.dish_name} (${gi.member_name})`,
      restaurant_id: gi.restaurant_id,
      restaurant_name: gi.restaurant_name,
      veg_type: gi.veg_type,
      spice_level: spice,
      quantity: gi.quantity,
      unit_price: gi.price,
      line_total: gi.price * gi.quantity,
    });
  }

  const firstRest = group.items[0];
  const timeline: OrderTimelineEvent[] = [
    {
      status: 'PLACED',
      timestamp: now,
      note: `Group order (${group.code}) placed for ${group.members.length} members`,
    },
  ];
  const confId = `conf_grp_${crypto.randomBytes(8).toString('hex')}`;

  await db.execute(
    `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, total, delivery_address, city, estimated_eta_minutes, timeline_json, confirmation_id, placed_at, updated_at, cancelled_at, sim_offset_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      orderId,
      hostUser.id,
      firstRest.restaurant_id,
      Array.from(new Set(group.items.map((i) => i.restaurant_name))).join(', '),
      'PLACED',
      JSON.stringify(items),
      group.total,
      group.total,
      hostUser.address,
      hostUser.city,
      28,
      JSON.stringify(timeline),
      confId,
      now,
      now,
      null,
      0,
    ]
  );

  await db.execute(
    `UPDATE group_orders SET status = 'ORDERED', order_id = $1 WHERE code = $2`,
    [orderId, group.code]
  );

  const updatedGroup = await getGroupOrder(group.code);
  const orderRow = await db.queryOne<DbOrderRow>('SELECT * FROM orders WHERE id = $1', [orderId]);
  return { group: updatedGroup, order: rowToOrder(orderRow!) };
}
