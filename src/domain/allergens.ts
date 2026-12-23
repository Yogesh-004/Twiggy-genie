export const CANONICAL_ALLERGENS = [
  'gluten',
  'dairy',
  'egg',
  'peanut',
  'tree_nut',
  'soy',
  'shellfish'
] as const;

export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

const CANONICAL_SET = new Set<string>(CANONICAL_ALLERGENS);

/**
 * Maps user-facing terms and synonyms to canonical allergen tags.
 * Generic "nut"/"nuts" intentionally expands to BOTH peanut and tree_nut.
 */
const ALLERGEN_SYNONYMS: Record<string, CanonicalAllergen[]> = {
  // Peanut
  peanut: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  moongphali: ['peanut'],
  moongphalli: ['peanut'],
  moongfali: ['peanut'],
  'moong fali': ['peanut'],
  mungfali: ['peanut'],
  mungphali: ['peanut'],
  'mung phali': ['peanut'],
  'ground nut': ['peanut'],
  'peanut butter': ['peanut'],
  singdana: ['peanut'],

  // Tree nuts
  tree_nut: ['tree_nut'],
  'tree nut': ['tree_nut'],
  'tree nuts': ['tree_nut'],
  treenut: ['tree_nut'],
  treenuts: ['tree_nut'],
  almond: ['tree_nut'],
  almonds: ['tree_nut'],
  badam: ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  kaju: ['tree_nut'],
  walnut: ['tree_nut'],
  walnuts: ['tree_nut'],
  akhrot: ['tree_nut'],
  pistachio: ['tree_nut'],
  pistachios: ['tree_nut'],
  pista: ['tree_nut'],
  hazelnut: ['tree_nut'],
  hazelnuts: ['tree_nut'],
  pecan: ['tree_nut'],
  pecans: ['tree_nut'],
  macadamia: ['tree_nut'],
  'pine nut': ['tree_nut'],
  'pine nuts': ['tree_nut'],

  // Generic nut covers BOTH peanut and tree_nut
  nut: ['peanut', 'tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  'all nuts': ['peanut', 'tree_nut'],
  dryfruit: ['tree_nut'],
  'dry fruit': ['tree_nut'],
  'dry fruits': ['tree_nut'],

  // Dairy
  dairy: ['dairy'],
  milk: ['dairy'],
  lactose: ['dairy'],
  cheese: ['dairy'],
  paneer: ['dairy'],
  butter: ['dairy'],
  ghee: ['dairy'],
  cream: ['dairy'],
  malai: ['dairy'],
  curd: ['dairy'],
  dahi: ['dairy'],
  yogurt: ['dairy'],
  yoghurt: ['dairy'],
  whey: ['dairy'],
  casein: ['dairy'],
  doodh: ['dairy'],
  makkhan: ['dairy'],
  lassi: ['dairy'],

  // Egg
  egg: ['egg'],
  eggs: ['egg'],
  anda: ['egg'],
  ande: ['egg'],
  omelette: ['egg'],
  omelet: ['egg'],
  eggwhite: ['egg'],
  'egg white': ['egg'],
  mayo: ['egg'],
  mayonnaise: ['egg'],

  // Gluten
  gluten: ['gluten'],
  wheat: ['gluten'],
  barley: ['gluten'],
  rye: ['gluten'],
  maida: ['gluten'],
  atta: ['gluten'],
  semolina: ['gluten'],
  rava: ['gluten'],
  suji: ['gluten'],
  sooji: ['gluten'],
  seitan: ['gluten'],
  celiac: ['gluten'],
  coeliac: ['gluten'],

  // Soy
  soy: ['soy'],
  soya: ['soy'],
  soybean: ['soy'],
  soybeans: ['soy'],
  'soy sauce': ['soy'],
  tofu: ['soy'],
  edamame: ['soy'],
  miso: ['soy'],
  tempeh: ['soy'],

  // Shellfish
  shellfish: ['shellfish'],
  'shell fish': ['shellfish'],
  prawn: ['shellfish'],
  prawns: ['shellfish'],
  shrimp: ['shellfish'],
  shrimps: ['shellfish'],
  crab: ['shellfish'],
  crabs: ['shellfish'],
  lobster: ['shellfish'],
  mussel: ['shellfish'],
  mussels: ['shellfish'],
  clam: ['shellfish'],
  clams: ['shellfish'],
  oyster: ['shellfish'],
  oysters: ['shellfish'],
  scallop: ['shellfish'],
  crustacean: ['shellfish'],
  crustaceans: ['shellfish'],
  jhinga: ['shellfish']
};

/**
 * Secondary dish-name safety scanner catches known allergen keywords
 * even when a dataset tag happens to be omitted.
 */
const DISH_NAME_SIGNALS: Array<{ allergen: CanonicalAllergen; pattern: RegExp }> = [
  { allergen: 'shellfish', pattern: /\b(prawn|prawns|shrimp|crab|lobster|shellfish|mussel|clam|oyster|jhinga)\b/i },
  { allergen: 'egg', pattern: /\b(egg|eggs|omelette|omelet|anda|bhurji)\b/i },
  { allergen: 'peanut', pattern: /\b(peanut|peanuts|groundnut|moongphali|moongfali|mungfali|chikki)\b/i },
  { allergen: 'tree_nut', pattern: /\b(almond|badam|cashew|kaju|walnut|pistachio|pista|hazelnut|pecan)\b/i },
  {
    allergen: 'dairy',
    pattern: /\b(paneer|butter|cheese|cream|milk|malai|ghee|dahi|curd|lassi|rabri|kheer|rasmalai|kulfi|gulab jamun|custard)\b/i
  },
  { allergen: 'soy', pattern: /\b(soy|soya|tofu|manchurian|schezwan|hakka|kung pao)\b/i },
  {
    allergen: 'gluten',
    pattern: /\b(naan|roti|paratha|kulcha|bhatura|bhature|noodle|noodles|pasta|bread|bun|pastry|brownie|roll|dabeli|vada pav|pav)\b/i
  }
];

export interface NormalizedAllergens {
  canonical: CanonicalAllergen[];
  unknown: string[];
  allPreserved: string[];
}

/**
 * Normalizes a list of user-supplied or profile allergen restrictions.
 * Unknown allergens are NEVER discarded — they are preserved for fail-closed handling.
 */
export function normalizeAllergenList(input: readonly string[]): NormalizedAllergens {
  const canonicalSet = new Set<CanonicalAllergen>();
  const unknownSet = new Set<string>();

  for (const raw of input) {
    const cleaned = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ');
    if (!cleaned) continue;

    const underscored = cleaned.replace(/\s+/g, '_');
    const direct = ALLERGEN_SYNONYMS[cleaned] ?? ALLERGEN_SYNONYMS[underscored];
    if (direct) {
      for (const c of direct) canonicalSet.add(c);
    } else if (CANONICAL_SET.has(underscored)) {
      canonicalSet.add(underscored as CanonicalAllergen);
    } else {
      unknownSet.add(underscored);
    }
  }

  const canonical = [...canonicalSet].sort();
  const unknown = [...unknownSet].sort();
  return {
    canonical,
    unknown,
    allPreserved: [...canonical, ...unknown]
  };
}

/**
 * Detects effective allergens on a dish combining dataset tags and dish-name signals.
 * If dish.allergens is null/undefined/not an array, marks data as incomplete (fail-closed).
 */
export function getDishEffectiveAllergens(dish: {
  name: string;
  vegType: string;
  allergens: unknown;
}): {
  tags: CanonicalAllergen[];
  unknownDishTags: string[];
  dataComplete: boolean;
} {
  if (!Array.isArray(dish.allergens)) {
    return { tags: [], unknownDishTags: [], dataComplete: false };
  }

  const set = new Set<CanonicalAllergen>();
  const unknownDishTags: string[] = [];

  for (const raw of dish.allergens) {
    if (typeof raw !== 'string') {
      return { tags: [], unknownDishTags: [], dataComplete: false };
    }
    const norm = normalizeAllergenList([raw]);
    for (const c of norm.canonical) set.add(c);
    for (const u of norm.unknown) unknownDishTags.push(u);
  }

  if (dish.vegType === 'egg') {
    set.add('egg');
  }

  for (const signal of DISH_NAME_SIGNALS) {
    if (signal.pattern.test(dish.name)) {
      set.add(signal.allergen);
    }
  }

  return {
    tags: [...set].sort(),
    unknownDishTags: [...new Set(unknownDishTags)].sort(),
    dataComplete: true
  };
}

export function checkDishAllergenSafety(
  dish: { name: string; vegType: string; allergens: unknown },
  restrictedAllergens: readonly string[]
): {
  safe: boolean;
  reasons: string[];
  code?: 'ALLERGEN_VIOLATION' | 'UNKNOWN_ALLERGEN';
  effectiveAllergens: CanonicalAllergen[];
} {
  const norm = normalizeAllergenList(restrictedAllergens);
  const dishInfo = getDishEffectiveAllergens(dish);

  // If user has no allergen restrictions at all, dish is allergen-safe.
  if (norm.canonical.length === 0 && norm.unknown.length === 0) {
    return { safe: true, reasons: [], effectiveAllergens: dishInfo.tags };
  }

  // Fail closed when dish allergen metadata is missing or malformed.
  if (!dishInfo.dataComplete) {
    return {
      safe: false,
      code: 'UNKNOWN_ALLERGEN',
      reasons: [`Allergen information is missing for "${dish.name}" — cannot confirm safety.`],
      effectiveAllergens: dishInfo.tags
    };
  }

  // Fail closed when user specifies an allergen not in the verified vocabulary.
  if (norm.unknown.length > 0) {
    return {
      safe: false,
      code: 'UNKNOWN_ALLERGEN',
      reasons: [
        `Unknown allergen restriction(s): ${norm.unknown.join(', ')}. Dataset does not track these allergens, so "${dish.name}" cannot be verified as safe.`
      ],
      effectiveAllergens: dishInfo.tags
    };
  }

  // Fail closed if dish carries unknown allergen tags.
  if (dishInfo.unknownDishTags.length > 0) {
    return {
      safe: false,
      code: 'UNKNOWN_ALLERGEN',
      reasons: [
        `"${dish.name}" contains unrecognized allergen tag(s): ${dishInfo.unknownDishTags.join(', ')}.`
      ],
      effectiveAllergens: dishInfo.tags
    };
  }

  const hits = norm.canonical.filter((a) => dishInfo.tags.includes(a));
  if (hits.length > 0) {
    return {
      safe: false,
      code: 'ALLERGEN_VIOLATION',
      reasons: [`"${dish.name}" contains restricted allergen(s): ${hits.join(', ')}.`],
      effectiveAllergens: dishInfo.tags
    };
  }

  return { safe: true, reasons: [], effectiveAllergens: dishInfo.tags };
}
