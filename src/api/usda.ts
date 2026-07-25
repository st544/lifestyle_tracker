/**
 * USDA FoodData Central API client (fetch-based, no SDK — same approach as the
 * Anthropic + Strava clients so it stays Expo Go friendly).
 *
 * Docs: https://fdc.nal.usda.gov/api-guide.html
 * Get a free key at: https://fdc.nal.usda.gov/api-key-signup.html
 *
 * We only use the food search endpoint. Nutrient values from the search API are
 * normalized to **per 100 g** for the standard datasets, so we surface a
 * `per100` macro block and let the caller scale by grams eaten.
 */

import { FoodMacros } from '../types';
import { round1 } from '../num';

const BASE = 'https://api.nal.usda.gov/fdc/v1';

/** USDA nutrient numbers we care about. */
const NUTRIENT = {
  energyKcal: 1008,
  protein: 1003,
  carbs: 1005,
  fat: 1004,
} as const;

export class UsdaError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'UsdaError';
    this.status = status;
  }
}

export class MissingUsdaKeyError extends UsdaError {
  constructor() {
    super('No USDA API key set. Add one in Goals & Settings.');
    this.name = 'MissingUsdaKeyError';
  }
}

/** Simplified search result, macros normalized per 100 g. */
export interface UsdaFood {
  fdcId: number;
  description: string;
  brandName?: string;
  /** Macros per 100 g (the unit USDA search reports). */
  per100: FoodMacros;
  /** Manufacturer serving size, when provided (grams). */
  servingSize?: number;
  servingSizeUnit?: string;
}

interface RawFoodNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  value?: number;
}

interface RawFood {
  fdcId: number;
  description: string;
  brandName?: string;
  brandOwner?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  foodNutrients?: RawFoodNutrient[];
}

function nutrientValue(nutrients: RawFoodNutrient[] | undefined, id: number): number | undefined {
  if (!nutrients) return undefined;
  const match = nutrients.find(
    (n) => n.nutrientId === id || n.nutrientNumber === String(id),
  );
  return typeof match?.value === 'number' ? match.value : undefined;
}

function toUsdaFood(raw: RawFood): UsdaFood {
  const calories = nutrientValue(raw.foodNutrients, NUTRIENT.energyKcal) ?? 0;
  return {
    fdcId: raw.fdcId,
    description: raw.description,
    brandName: raw.brandName ?? raw.brandOwner,
    per100: {
      calories: Math.round(calories),
      proteinG: round1(nutrientValue(raw.foodNutrients, NUTRIENT.protein)),
      carbsG: round1(nutrientValue(raw.foodNutrients, NUTRIENT.carbs)),
      fatG: round1(nutrientValue(raw.foodNutrients, NUTRIENT.fat)),
    },
    servingSize: raw.servingSize,
    servingSizeUnit: raw.servingSizeUnit,
  };
}

/**
 * Search foods by query. Returns up to `pageSize` simplified results, filtered
 * to those that actually report calories (so the UI never shows a 0-kcal row).
 */
export async function searchFoods(
  query: string,
  apiKey: string,
  pageSize = 25,
): Promise<UsdaFood[]> {
  const key = apiKey?.trim();
  if (!key) throw new MissingUsdaKeyError();
  if (!query.trim()) return [];

  const url =
    `${BASE}/foods/search?api_key=${encodeURIComponent(key)}` +
    `&query=${encodeURIComponent(query.trim())}` +
    `&pageSize=${pageSize}` +
    // Prefer whole-food datasets first; they have clean per-100g values.
    `&dataType=${encodeURIComponent('Foundation,SR Legacy,Branded')}`;

  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json' } });
  } catch (err: any) {
    throw new UsdaError(`Network error contacting USDA: ${err?.message ?? 'unknown'}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 403 || res.status === 401) {
      throw new UsdaError('USDA rejected the API key (403). Check it in Goals & Settings.', res.status);
    }
    throw new UsdaError(`USDA search failed (${res.status}): ${text.slice(0, 120)}`, res.status);
  }
  const data = await res.json();
  const foods: RawFood[] = Array.isArray(data?.foods) ? data.foods : [];
  return foods.map(toUsdaFood).filter((f) => f.per100.calories > 0);
}

/** A human-sized amount of a food — what people actually eat it in. */
export interface Portion {
  /** Singular noun for one unit, e.g. "egg", "slice", "serving", "cup". */
  label: string;
  /** Plural form when quantity ≠ 1, e.g. "eggs". */
  labelPlural: string;
  grams: number;
}

/**
 * Common household portions by food keyword, most specific first.
 *
 * Nobody logs food in grams. "2 eggs" or "1 slice" is how people think about
 * what they ate, and USDA only supplies a serving size for branded items — the
 * whole-food datasets (which is most of what you search) come back with nothing
 * but per-100g values. This table fills that gap.
 *
 * Weights are standard USDA reference amounts (a large egg is 50 g, a slice of
 * bread 28 g, a medium banana 118 g). It's a heuristic on the food NAME, so it
 * is approximate by nature — the grams field stays editable for anyone who
 * wants to be exact.
 */
const COMMON_PORTIONS: { match: RegExp; label: string; labelPlural: string; grams: number }[] = [
  { match: /\begg white/i,             label: 'white',   labelPlural: 'whites',   grams: 33 },
  { match: /\begg\b/i,                 label: 'egg',     labelPlural: 'eggs',     grams: 50 },
  { match: /bread|toast|bagel/i,       label: 'slice',   labelPlural: 'slices',   grams: 28 },
  { match: /tortilla|wrap\b/i,         label: 'tortilla', labelPlural: 'tortillas', grams: 45 },
  { match: /banana/i,                  label: 'banana',  labelPlural: 'bananas',  grams: 118 },
  { match: /apple\b/i,                 label: 'apple',   labelPlural: 'apples',   grams: 182 },
  { match: /orange\b/i,                label: 'orange',  labelPlural: 'oranges',  grams: 131 },
  { match: /avocado/i,                 label: 'avocado', labelPlural: 'avocados', grams: 150 },
  { match: /sweet potato/i,            label: 'potato',  labelPlural: 'potatoes', grams: 130 },
  { match: /potato/i,                  label: 'potato',  labelPlural: 'potatoes', grams: 173 },
  { match: /chicken.*breast|breast.*chicken/i, label: 'breast', labelPlural: 'breasts', grams: 174 },
  { match: /salmon|tuna|cod\b|tilapia/i, label: 'fillet', labelPlural: 'fillets', grams: 154 },
  { match: /ground beef|steak|pork chop/i, label: 'serving', labelPlural: 'servings', grams: 113 },
  { match: /protein powder|whey/i,     label: 'scoop',   labelPlural: 'scoops',   grams: 31 },
  { match: /peanut butter|almond butter/i, label: 'tbsp', labelPlural: 'tbsp',    grams: 32 },
  { match: /olive oil|butter\b|coconut oil/i, label: 'tbsp', labelPlural: 'tbsp', grams: 14 },
  { match: /honey|syrup/i,             label: 'tbsp',    labelPlural: 'tbsp',     grams: 21 },
  { match: /almond|walnut|cashew|peanut|nuts?\b/i, label: 'oz', labelPlural: 'oz', grams: 28 },
  { match: /cheese/i,                  label: 'slice',   labelPlural: 'slices',   grams: 28 },
  { match: /milk|juice\b/i,            label: 'cup',     labelPlural: 'cups',     grams: 244 },
  { match: /yogurt|yoghurt/i,          label: 'cup',     labelPlural: 'cups',     grams: 170 },
  { match: /oats|oatmeal|granola|cereal/i, label: 'serving', labelPlural: 'servings', grams: 40 },
  { match: /rice\b/i,                  label: 'cup',     labelPlural: 'cups',     grams: 158 },
  { match: /pasta|spaghetti|noodle|macaroni/i, label: 'serving', labelPlural: 'servings', grams: 56 },
  { match: /soup|stew|chili/i,         label: 'cup',     labelPlural: 'cups',     grams: 245 },
];

const GRAM_PORTION: Portion = { label: '100 g', labelPlural: '× 100 g', grams: 100 };

/**
 * The portions to offer for a food, best guess first. Prefers the
 * manufacturer's own serving size (branded items), then a keyword-matched
 * household portion, and always ends with a plain 100 g option so an exact
 * value is never more than one tap away.
 */
export function householdPortions(food: Pick<UsdaFood, 'description' | 'servingSize' | 'servingSizeUnit'>): Portion[] {
  const out: Portion[] = [];

  // Manufacturer serving, when it's actually a mass we can scale from per-100g.
  const unit = (food.servingSizeUnit ?? '').toLowerCase();
  if (food.servingSize && food.servingSize > 0 && (unit === 'g' || unit === 'gram' || unit === 'grams')) {
    out.push({ label: 'serving', labelPlural: 'servings', grams: Math.round(food.servingSize) });
  }

  const hit = COMMON_PORTIONS.find((p) => p.match.test(food.description));
  if (hit && !out.some((p) => Math.abs(p.grams - hit.grams) < 2)) {
    out.push({ label: hit.label, labelPlural: hit.labelPlural, grams: hit.grams });
  }

  out.push(GRAM_PORTION);
  return out;
}

/** Label for a quantity of a portion, e.g. "2 eggs (100 g)". */
export function describePortion(portion: Portion, qty: number): string {
  const grams = Math.round(portion.grams * qty);
  if (portion === GRAM_PORTION || portion.label === '100 g') return `${grams} g`;
  const qtyLabel = Number.isInteger(qty) ? String(qty) : qty.toFixed(1);
  const noun = qty === 1 ? portion.label : portion.labelPlural;
  return `${qtyLabel} ${noun} (${grams} g)`;
}

/** Scale a per-100g macro block to `grams`, rounding to sensible precision. */
export function scaleMacros(per100: FoodMacros, grams: number): FoodMacros {
  const f = grams / 100;
  return {
    calories: Math.round(per100.calories * f),
    proteinG: round1((per100.proteinG ?? 0) * f),
    carbsG: round1((per100.carbsG ?? 0) * f),
    fatG: round1((per100.fatG ?? 0) * f),
  };
}

