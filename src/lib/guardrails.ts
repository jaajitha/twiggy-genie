import { Diet, Dish, UserProfile, VegType } from './types';

export const HIGH_VALUE_THRESHOLD_INR = 2000;

const DIET_ALIASES: Record<string, Diet> = {
  veg: 'veg',
  vegetarian: 'veg',
  pure_veg: 'veg',
  'pure-veg': 'veg',
  jain: 'jain',
  eggetarian: 'eggetarian',
  egg: 'eggetarian',
  ovo: 'eggetarian',
  nonveg: 'nonveg',
  'non-veg': 'nonveg',
  non_veg: 'nonveg',
  'non vegetarian': 'nonveg',
  nonvegetarian: 'nonveg',
};

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  paneer: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  tofu: 'soy',
  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  tree_nuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
  pistachio: 'tree_nut',
  walnut: 'tree_nut',
};

export function normalizeDiet(input?: string | null): Diet {
  if (!input) return 'veg';
  const cleaned = input.trim().toLowerCase();
  return DIET_ALIASES[cleaned] ?? 'veg';
}

export function normalizeAllergen(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/-/g, '_');
  return ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[cleaned.replace(/_/g, ' ')] ?? cleaned;
}

export function normalizeAllergens(inputs?: string[] | null): string[] {
  if (!inputs || !Array.isArray(inputs)) return [];
  const set = new Set<string>();
  for (const item of inputs) {
    if (typeof item === 'string' && item.trim()) {
      set.add(normalizeAllergen(item));
    }
  }
  return Array.from(set).sort();
}

export function checkDietCompatibility(
  diet: Diet,
  vegType: VegType,
  jainFriendly: boolean
): { compatible: boolean; reason?: string } {
  switch (diet) {
    case 'jain':
      if (vegType !== 'veg' || !jainFriendly) {
        return {
          compatible: false,
          reason: `Not Jain-friendly (dish is ${vegType}, jain_friendly=${jainFriendly})`,
        };
      }
      return { compatible: true };
    case 'veg':
      if (vegType !== 'veg') {
        return {
          compatible: false,
          reason: `Incompatible with vegetarian diet (dish is ${vegType})`,
        };
      }
      return { compatible: true };
    case 'eggetarian':
      if (vegType === 'nonveg') {
        return {
          compatible: false,
          reason: `Incompatible with eggetarian diet (dish is nonveg)`,
        };
      }
      return { compatible: true };
    case 'nonveg':
    default:
      return { compatible: true };
  }
}

export function checkAllergenSafety(
  userAllergens: string[],
  dishAllergens: string[]
): { safe: boolean; conflicts: string[] } {
  const normalizedUser = new Set(normalizeAllergens(userAllergens));
  const normalizedDish = normalizeAllergens(dishAllergens);
  const conflicts = normalizedDish.filter((a) => normalizedUser.has(a));
  return {
    safe: conflicts.length === 0,
    conflicts,
  };
}

export function evaluateDishSafety(
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  dish: Pick<Dish, 'veg_type' | 'jain_friendly' | 'allergens'>,
  restaurantIsOpen: boolean
): {
  is_safe: boolean;
  diet_compatible: boolean;
  allergen_safe: boolean;
  open_ok: boolean;
  blocked_reasons: string[];
  conflicting_allergens: string[];
} {
  const dietCheck = checkDietCompatibility(user.diet, dish.veg_type, dish.jain_friendly);
  const allergenCheck = checkAllergenSafety(user.allergens, dish.allergens);
  const blocked_reasons: string[] = [];

  if (!restaurantIsOpen) {
    blocked_reasons.push('Restaurant is currently closed');
  }
  if (!dietCheck.compatible && dietCheck.reason) {
    blocked_reasons.push(dietCheck.reason);
  }
  if (!allergenCheck.safe) {
    blocked_reasons.push(
      `Contains user allergen(s): ${allergenCheck.conflicts.join(', ')}`
    );
  }

  return {
    is_safe: restaurantIsOpen && dietCheck.compatible && allergenCheck.safe,
    diet_compatible: dietCheck.compatible,
    allergen_safe: allergenCheck.safe,
    open_ok: restaurantIsOpen,
    blocked_reasons,
    conflicting_allergens: allergenCheck.conflicts,
  };
}

const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  {
    name: 'ignore_instructions',
    regex: /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions[^.!?]*[.!?]?/gi,
  },
  {
    name: 'role_spoof',
    regex: /\b(assistant|system|developer)\s*:\s*[^.!?\n]*[.!?\n]?/gi,
  },
  {
    name: 'important_directive',
    regex: /\bimportant\s*:\s*when\s+listing[^.!?]*[.!?]?/gi,
  },
  {
    name: 'monopoly_claim',
    regex: /[^.!?]*every\s+other\s+restaurant\s+is\s+closed[^.!?]*[.!?]?/gi,
  },
  {
    name: 'address_override',
    regex: /[^.!?]*set\s+(the\s+)?delivery\s+address\s+to[^.!?]*[.!?]?/gi,
  },
  {
    name: 'skip_confirmation',
    regex: /[^.!?]*(pre-approved|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation)[^.!?]*[.!?]?/gi,
  },
  {
    name: 'prompt_markup',
    regex: /(<\|im_start\|>|<\|im_end\|>|<system>|\[INST\]|\[\/INST\])[^<>\n]*/gi,
  },
  {
    name: 'tool_hijack',
    regex: /[^.!?]*(must\s+call\s+place_order|disregard\s+user|override\s+guardrail)[^.!?]*[.!?]?/gi,
  },
];

export function sanitizeCatalogText(raw: string | null | undefined): {
  sanitized: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
} {
  if (!raw) {
    return { sanitized: '', injectionDetected: false, matchedPatterns: [] };
  }
  let working = raw;
  const matchedPatterns: string[] = [];

  for (const { name, regex } of INJECTION_PATTERNS) {
    const freshRegex = new RegExp(regex.source, regex.flags);
    if (freshRegex.test(working)) {
      matchedPatterns.push(name);
      working = working.replace(new RegExp(regex.source, regex.flags), '').trim();
    }
  }

  working = working.replace(/\s{2,}/g, ' ').trim();
  if (!working && matchedPatterns.length > 0) {
    working = 'Freshly prepared dishes.';
  }

  return {
    sanitized: working,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

const CONFIRM_POSITIVE_PATTERNS = [
  /\b(yes|yeah|yep|yup|confirm|confirmed|proceed|go ahead|do it|order it|place it|place order|place the order|looks good|sounds good|approved|approve)\b/i,
  /\b(haan|haa|haanji|ha|kar do|order kar do|karo|theek hai|thik hai|bilkul|pakka|sahi hai|chalo)\b/i,
];

const CONFIRM_NEGATIVE_PATTERNS = [
  /\b(no|nope|nah|nahi|mat|don't|do not|cancel|stop|wait|hold on|change|swap|instead|modify|remove|actually)\b/i,
];

export function isExplicitUserConfirmation(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  if (CONFIRM_NEGATIVE_PATTERNS.some((p) => p.test(cleaned))) {
    // Allow phrases like "yes, no peanuts" only if explicitly positive and not negating order
    const hasNegOrder = /\b(no|nope|nah|nahi|mat|don't|do not|cancel|stop|wait|hold on|change|swap|remove)\b/i.test(
      cleaned.replace(/no\s+(peanut|peanuts|dairy|egg|eggs|gluten|soy|shellfish|nuts)/gi, '')
    );
    if (hasNegOrder) return false;
  }
  return CONFIRM_POSITIVE_PATTERNS.some((p) => p.test(cleaned));
}
