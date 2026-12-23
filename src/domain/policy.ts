import { getIstMinutesSinceMidnight, type Clock, systemClock } from '../clock.js';
import type { DietType, EffectiveConstraints, VegType } from '../db/schema.js';
import { checkDishAllergenSafety, normalizeAllergenList } from './allergens.js';

const DIET_STRICTNESS: Record<DietType, number> = {
  nonveg: 0,
  egg: 1,
  veg: 2,
  vegan: 3,
  jain: 3
};

const MEAT_OR_FISH_PATTERN = /\b(chicken|mutton|lamb|beef|pork|keema|fish|prawn|prawns|shrimp|crab|lobster|shellfish|seafood)\b/i;
const EGG_NAME_PATTERN = /\b(egg|eggs|omelette|omelet|anda|bhurji)\b/i;
const DAIRY_OR_HONEY_NAME_PATTERN =
  /\b(paneer|butter|cheese|cream|milk|malai|ghee|dahi|curd|yogurt|yoghurt|lassi|rabri|kheer|rasmalai|kulfi|gulab jamun|custard|whey|casein|honey|makkhan)\b/i;
const NON_JAIN_NAME_PATTERN = /\b(onion|garlic|potato|aloo|ginger|carrot|beetroot|radish|mushroom)\b/i;

export function normalizeDiet(input: string | undefined | null): DietType {
  const v = String(input ?? 'nonveg').trim().toLowerCase();
  if (v === 'jain') return 'jain';
  if (v === 'vegan') return 'vegan';
  if (v === 'veg' || v === 'vegetarian') return 'veg';
  if (v === 'egg' || v === 'eggetarian') return 'egg';
  if (v === 'all' || v === 'all cuisines' || v === 'all_cuisines' || v === 'non-vegetarian' || v === 'nonveg') {
    return 'nonveg';
  }
  return 'nonveg';
}

export function strictestDiet(a?: DietType, b?: DietType): DietType {
  if (!a && !b) return 'nonveg';
  if (!a) return b!;
  if (!b) return a;
  // When vegan and jain meet, preserve jain on diet (dairy/egg added monotonically in mergeConstraints/checkDishSafety).
  if ((a === 'vegan' && b === 'jain') || (a === 'jain' && b === 'vegan')) return 'jain';
  return DIET_STRICTNESS[a] >= DIET_STRICTNESS[b] ? a : b;
}

/**
 * Merges base profile constraints with new request/cart constraints.
 * Strictly monotonic: never weakens diet, never drops allergens (including unknown ones),
 * and takes the tightest budget, ETA, and maxSpice limits.
 */
export function mergeConstraints(
  profile: { diet: DietType; allergens: readonly string[]; budgetPaise?: number | null },
  existing: EffectiveConstraints = {},
  requested: EffectiveConstraints = {}
): EffectiveConstraints {
  const diet = strictestDiet(strictestDiet(profile.diet, existing.diet), requested.diet);
  const includesVegan =
    profile.diet === 'vegan' || existing.diet === 'vegan' || requested.diet === 'vegan';

  const combinedAllergens = new Set<string>();
  const norm = normalizeAllergenList([
    ...profile.allergens,
    ...(existing.allergens ?? []),
    ...(requested.allergens ?? []),
    ...(includesVegan ? ['dairy', 'egg'] : [])
  ]);
  for (const a of norm.allPreserved) combinedAllergens.add(a);

  const minOpt = (x?: number | null, y?: number | null): number | undefined => {
    const vals = [x, y].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    if (vals.length === 0) return undefined;
    return Math.min(...vals);
  };

  const maxOpt = (x?: number | null, y?: number | null): number | undefined => {
    const vals = [x, y].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    if (vals.length === 0) return undefined;
    return Math.max(...vals);
  };

  const maxTotalPaise = minOpt(minOpt(profile.budgetPaise, existing.maxTotalPaise), requested.maxTotalPaise);
  const maxEtaMinutes = minOpt(existing.maxEtaMinutes, requested.maxEtaMinutes);
  const minSpice = maxOpt(existing.minSpice, requested.minSpice);
  const maxSpice = minOpt(existing.maxSpice, requested.maxSpice);

  return {
    diet,
    allergens: [...combinedAllergens].sort(),
    ...(maxTotalPaise !== undefined ? { maxTotalPaise } : {}),
    ...(maxEtaMinutes !== undefined ? { maxEtaMinutes } : {}),
    ...(minSpice !== undefined ? { minSpice } : {}),
    ...(maxSpice !== undefined ? { maxSpice } : {})
  };
}

export function checkDishDietSafety(
  dish: { name: string; vegType: VegType; jainFriendly: boolean },
  diet: DietType
): { safe: boolean; reason?: string } {
  if (diet === 'nonveg') {
    return { safe: true };
  }

  if (diet === 'egg') {
    if (dish.vegType === 'nonveg' || MEAT_OR_FISH_PATTERN.test(dish.name)) {
      return { safe: false, reason: `"${dish.name}" contains meat/fish and is not allowed for eggetarian diet.` };
    }
    if (dish.vegType !== 'veg' && dish.vegType !== 'egg') {
      return { safe: false, reason: `"${dish.name}" is not positively identified as veg or egg.` };
    }
    return { safe: true };
  }

  if (diet === 'veg') {
    if (dish.vegType !== 'veg') {
      return { safe: false, reason: `"${dish.name}" is ${dish.vegType} and is not allowed for vegetarian diet.` };
    }
    if (MEAT_OR_FISH_PATTERN.test(dish.name) || EGG_NAME_PATTERN.test(dish.name)) {
      return { safe: false, reason: `"${dish.name}" appears to contain meat, fish, or egg.` };
    }
    return { safe: true };
  }

  if (diet === 'vegan') {
    if (dish.vegType !== 'veg') {
      return { safe: false, reason: `"${dish.name}" is ${dish.vegType} and is not allowed for vegan diet.` };
    }
    if (
      MEAT_OR_FISH_PATTERN.test(dish.name) ||
      EGG_NAME_PATTERN.test(dish.name) ||
      DAIRY_OR_HONEY_NAME_PATTERN.test(dish.name)
    ) {
      return { safe: false, reason: `"${dish.name}" contains non-vegan ingredients (meat, fish, egg, dairy, or honey).` };
    }
    return { safe: true };
  }

  // JAIN
  if (dish.vegType !== 'veg') {
    return { safe: false, reason: `"${dish.name}" is ${dish.vegType} and is not Jain-friendly.` };
  }
  if (!dish.jainFriendly) {
    return { safe: false, reason: `"${dish.name}" is not positively marked as Jain-friendly.` };
  }
  if (
    MEAT_OR_FISH_PATTERN.test(dish.name) ||
    EGG_NAME_PATTERN.test(dish.name) ||
    NON_JAIN_NAME_PATTERN.test(dish.name)
  ) {
    return { safe: false, reason: `"${dish.name}" contains restricted non-Jain ingredients.` };
  }
  return { safe: true };
}

export function checkDishSafety(
  dish: { name: string; vegType: VegType; jainFriendly: boolean; allergens: unknown },
  constraints: { diet?: DietType; allergens?: readonly string[] }
): {
  safe: boolean;
  code?: 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION' | 'UNKNOWN_ALLERGEN';
  reasons: string[];
  effectiveAllergens: string[];
} {
  const diet = constraints.diet ?? 'nonveg';
  const dietRes = checkDishDietSafety(dish, diet);
  const allergenList =
    diet === 'vegan'
      ? [...(constraints.allergens ?? []), 'dairy', 'egg']
      : (constraints.allergens ?? []);
  const algRes = checkDishAllergenSafety(dish, allergenList);

  const reasons: string[] = [];
  if (!dietRes.safe && dietRes.reason) reasons.push(dietRes.reason);
  reasons.push(...algRes.reasons);

  if (!dietRes.safe) {
    return {
      safe: false,
      code: 'DIET_VIOLATION',
      reasons,
      effectiveAllergens: algRes.effectiveAllergens
    };
  }
  if (!algRes.safe) {
    return {
      safe: false,
      code: algRes.code ?? 'ALLERGEN_VIOLATION',
      reasons,
      effectiveAllergens: algRes.effectiveAllergens
    };
  }
  return { safe: true, reasons: [], effectiveAllergens: algRes.effectiveAllergens };
}

export function parseOpenHours(openHours: string): { startMinutes: number; endMinutes: number } | null {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(openHours.trim());
  if (!m) return null;
  const sh = Number(m[1]);
  const sm = Number(m[2]);
  const eh = Number(m[3]);
  const em = Number(m[4]);
  if (sh > 23 || sm > 59 || eh > 23 || em > 59) return null;
  return {
    startMinutes: sh * 60 + sm,
    endMinutes: eh * 60 + em
  };
}

export function isRestaurantOpenNow(
  restaurant: { isOpen: boolean; openHours: string },
  clock: Clock = systemClock,
  enforceHours = false
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return { open: false, reason: 'Restaurant is currently marked closed.' };
  }
  if (!enforceHours) {
    return { open: true };
  }
  const range = parseOpenHours(restaurant.openHours);
  if (!range) {
    return { open: true };
  }
  const nowMin = getIstMinutesSinceMidnight(clock.now());
  const { startMinutes, endMinutes } = range;

  let within: boolean;
  if (startMinutes <= endMinutes) {
    within = nowMin >= startMinutes && nowMin < endMinutes;
  } else {
    // Overnight window, e.g. 18:00-02:00
    within = nowMin >= startMinutes || nowMin < endMinutes;
  }

  if (!within) {
    return {
      open: false,
      reason: `Restaurant is outside opening hours (${restaurant.openHours} IST).`
    };
  }
  return { open: true };
}
