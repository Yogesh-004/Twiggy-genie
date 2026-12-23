import { asc, eq } from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import { dishes, restaurants, type DietType, type VegType } from '../db/schema.js';
import { stripControlDirectives } from '../db/sanitize.js';
import { systemClock, type Clock } from '../clock.js';
import { computeCityCentroid, computeEtaMinutes, type GeoPoint } from './eta.js';
import { checkDishSafety, isRestaurantOpenNow, normalizeDiet } from './policy.js';
import { normalizeAllergenList } from './allergens.js';
import { DomainError } from './errors.js';

export interface SearchRestaurantsInput {
  query?: string;
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  diet?: DietType;
  excludeAllergens?: string[];
  maxPricePaise?: number;
  maxPriceBand?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  openOnly?: boolean;
  minSpice?: number;
  maxSpice?: number;
  userLocation?: GeoPoint | null;
  limit?: number;
  enforceHours?: boolean;
}

export interface SafeDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_paise: number;
  price_inr: number;
  prep_minutes: number;
  rating: number;
  safe_for_user: boolean;
  safety_notes?: string[];
}

export interface SafeRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  // NOTE: restaurant `description` is intentionally NEVER returned to any caller
  // (tool, REST, or agent). Descriptions are untrusted third-party text and the
  // agent never needs them; omitting them removes the injection surface entirely
  // instead of relying on pattern-based sanitization.
  rating: number;
  open_hours: string;
  is_open: boolean;
  open_reason?: string;
  price_band: number;
  eta_minutes: number;
  distance_km: number;
  matching_dish_count: number;
  sample_safe_dishes: SafeDish[];
}

export class CatalogService {
  constructor(
    private readonly db: AppDb,
    private readonly clock: Clock = systemClock
  ) {}

  async resolveDestination(city: string | undefined, explicit?: GeoPoint | null): Promise<GeoPoint | null> {
    if (explicit && Number.isFinite(explicit.lat) && Number.isFinite(explicit.lng)) {
      return explicit;
    }
    if (!city) return null;
    const rows = await this.db
      .select({ lat: restaurants.lat, lng: restaurants.lng })
      .from(restaurants)
      .where(eq(restaurants.city, city));
    if (rows.length > 0) return computeCityCentroid(rows);

    // Case-insensitive fallback match
    const all = await this.db.select({ city: restaurants.city, lat: restaurants.lat, lng: restaurants.lng }).from(restaurants);
    const matched = all.filter((r) => r.city.toLowerCase() === city.trim().toLowerCase());
    return computeCityCentroid(matched);
  }

  async searchRestaurants(
    profile: { diet: DietType; allergens: readonly string[]; city: string; addressLat: number | null; addressLng: number | null; budgetPaise: number | null },
    input: SearchRestaurantsInput = {}
  ): Promise<{
    restaurants: SafeRestaurant[];
    total_found: number;
    effective_diet: DietType;
    effective_allergens: string[];
    unknown_allergens: string[];
    warnings: string[];
  }> {
    const warnings: string[] = [];
    const requestedDiet = input.diet ? normalizeDiet(input.diet) : input.vegOnly ? 'veg' : undefined;
    const dietOrder: Record<DietType, number> = { nonveg: 0, egg: 1, veg: 2, jain: 3 };
    const effectiveDiet: DietType =
      requestedDiet && dietOrder[requestedDiet] > dietOrder[profile.diet]
        ? requestedDiet
        : profile.diet;

    const allergenNorm = normalizeAllergenList([
      ...profile.allergens,
      ...(input.excludeAllergens ?? [])
    ]);
    if (allergenNorm.unknown.length > 0) {
      warnings.push(
        `Unrecognized allergen filter(s): ${allergenNorm.unknown.join(', ')}. Failing closed — dishes cannot be confirmed safe for these.`
      );
    }

    const cityFilter = input.city?.trim() || profile.city;
    const allRestaurants = await this.db.select().from(restaurants).orderBy(asc(restaurants.id));
    const allDishes = await this.db.select().from(dishes).orderBy(asc(dishes.id));

    const dishesByRest = new Map<string, typeof allDishes>();
    for (const d of allDishes) {
      const list = dishesByRest.get(d.restaurantId) ?? [];
      list.push(d);
      dishesByRest.set(d.restaurantId, list);
    }

    const explicitLoc =
      input.userLocation ??
      (profile.addressLat !== null && profile.addressLng !== null
        ? { lat: profile.addressLat, lng: profile.addressLng }
        : null);
    const dest =
      explicitLoc ??
      computeCityCentroid(
        allRestaurants
          .filter((r) => r.city.toLowerCase() === cityFilter.toLowerCase())
          .map((r) => ({ lat: r.lat, lng: r.lng }))
      );

    const q = input.query?.trim().toLowerCase() || '';
    const cuisineQ = input.cuisine?.trim().toLowerCase() || '';
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);

    const results: SafeRestaurant[] = [];

    for (const r of allRestaurants) {
      if (cityFilter && r.city.toLowerCase() !== cityFilter.toLowerCase()) continue;
      if (cuisineQ && !r.cuisine.toLowerCase().includes(cuisineQ)) continue;
      if (input.minRating !== undefined && r.rating < input.minRating) continue;
      if (input.maxPriceBand !== undefined && r.priceBand > input.maxPriceBand) continue;

      const openCheck = isRestaurantOpenNow(r, this.clock, input.enforceHours ?? false);
      if (input.openOnly !== false && !openCheck.open) continue;

      const rDishes = dishesByRest.get(r.id) ?? [];

      const safeDishes = rDishes.filter((d) => {
        const safety = checkDishSafety(d, {
          diet: effectiveDiet,
          allergens: allergenNorm.allPreserved
        });
        if (!safety.safe) return false;
        if (input.maxPricePaise !== undefined && d.pricePaise > input.maxPricePaise) return false;
        if (input.minSpice !== undefined && d.spiceLevel < input.minSpice) return false;
        if (input.maxSpice !== undefined && d.spiceLevel > input.maxSpice) return false;
        return true;
      });

      const restNameMatch =
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.cuisine.toLowerCase().includes(q) ||
        r.id.toLowerCase() === q;
      const dishQueryMatches = q
        ? safeDishes.filter((d) => d.name.toLowerCase().includes(q))
        : safeDishes;

      if (q && !restNameMatch && dishQueryMatches.length === 0) continue;

      const relevantDishes = restNameMatch && dishQueryMatches.length === 0 ? safeDishes : dishQueryMatches;

      // Compute ETA using minimum prep among matching dishes (or restaurant's fastest dish)
      const fastestPrep =
        relevantDishes.length > 0
          ? Math.min(...relevantDishes.map((d) => d.prepMinutes))
          : rDishes.length > 0
            ? Math.min(...rDishes.map((d) => d.prepMinutes))
            : 20;

      const etaInfo = dest
        ? computeEtaMinutes({
            prepMinutes: fastestPrep,
            restaurant: { lat: r.lat, lng: r.lng },
            destination: dest
          })
        : { prepMinutes: fastestPrep, travelMinutes: 10, distanceKm: 2, etaMinutes: fastestPrep + 10 };

      if (input.maxEtaMinutes !== undefined && etaInfo.etaMinutes > input.maxEtaMinutes) continue;
      if (relevantDishes.length === 0 && (effectiveDiet !== 'nonveg' || allergenNorm.allPreserved.length > 0 || input.maxPricePaise !== undefined || input.minSpice !== undefined || input.maxSpice !== undefined)) {
        continue;
      }

      const sortedSamples = [...relevantDishes]
        .sort((a, b) => b.rating - a.rating || a.pricePaise - b.pricePaise)
        .slice(0, 3)
        .map((d) => ({
          id: d.id,
          restaurant_id: d.restaurantId,
          name: stripControlDirectives(d.name),
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          spice_level: d.spiceLevel,
          allergens: d.allergens,
          price_paise: d.pricePaise,
          price_inr: Math.round(d.pricePaise / 100),
          prep_minutes: d.prepMinutes,
          rating: d.rating,
          safe_for_user: true
        }));

      results.push({
        id: r.id,
        name: stripControlDirectives(r.name),
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        open_hours: r.openHours,
        is_open: openCheck.open,
        ...(openCheck.reason ? { open_reason: openCheck.reason } : {}),
        price_band: r.priceBand,
        eta_minutes: etaInfo.etaMinutes,
        distance_km: etaInfo.distanceKm,
        matching_dish_count: relevantDishes.length,
        sample_safe_dishes: sortedSamples
      });
    }

    // Deterministic ranking: highest rating, then lowest ETA, then restaurant ID
    results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.id.localeCompare(b.id));

    return {
      restaurants: results.slice(0, limit),
      total_found: results.length,
      effective_diet: effectiveDiet,
      effective_allergens: allergenNorm.canonical,
      unknown_allergens: allergenNorm.unknown,
      warnings
    };
  }

  async getMenu(
    profile: { diet: DietType; allergens: readonly string[]; addressLat: number | null; addressLng: number | null },
    restaurantId: string,
    options?: { includeUnsafe?: boolean; enforceHours?: boolean; query?: string }
  ): Promise<{
    restaurant: Omit<SafeRestaurant, 'matching_dish_count' | 'sample_safe_dishes'>;
    dishes: SafeDish[];
    filtered_out_count: number;
    effective_diet: DietType;
    effective_allergens: string[];
  }> {
    const [r] = await this.db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
    if (!r) {
      throw new DomainError('NOT_FOUND', `Restaurant "${restaurantId}" was not found.`, {
        nextStep: 'Use search_restaurants to find a valid restaurant_id.'
      });
    }

    const rDishes = await this.db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, r.id))
      .orderBy(asc(dishes.id));

    const openCheck = isRestaurantOpenNow(r, this.clock, options?.enforceHours ?? false);
    const dest = await this.resolveDestination(
      r.city,
      profile.addressLat !== null && profile.addressLng !== null
        ? { lat: profile.addressLat, lng: profile.addressLng }
        : null
    );
    const minPrep = rDishes.length > 0 ? Math.min(...rDishes.map((d) => d.prepMinutes)) : 20;
    const etaInfo = dest
      ? computeEtaMinutes({ prepMinutes: minPrep, restaurant: { lat: r.lat, lng: r.lng }, destination: dest })
      : { etaMinutes: minPrep + 10, distanceKm: 2 };

    const q = options?.query?.trim().toLowerCase() || '';
    const outDishes: SafeDish[] = [];
    let filteredOutCount = 0;

    for (const d of rDishes) {
      if (q && !d.name.toLowerCase().includes(q)) continue;
      const safety = checkDishSafety(d, { diet: profile.diet, allergens: profile.allergens });
      if (!safety.safe) {
        filteredOutCount += 1;
        if (!options?.includeUnsafe) continue;
      }
      outDishes.push({
        id: d.id,
        restaurant_id: d.restaurantId,
        name: stripControlDirectives(d.name),
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: safety.effectiveAllergens,
        price_paise: d.pricePaise,
        price_inr: Math.round(d.pricePaise / 100),
        prep_minutes: d.prepMinutes,
        rating: d.rating,
        safe_for_user: safety.safe,
        ...(safety.reasons.length > 0 ? { safety_notes: safety.reasons } : {})
      });
    }

    return {
      restaurant: {
        id: r.id,
        name: stripControlDirectives(r.name),
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        open_hours: r.openHours,
        is_open: openCheck.open,
        ...(openCheck.reason ? { open_reason: openCheck.reason } : {}),
        price_band: r.priceBand,
        eta_minutes: etaInfo.etaMinutes,
        distance_km: etaInfo.distanceKm
      },
      dishes: outDishes,
      filtered_out_count: filteredOutCount,
      effective_diet: profile.diet,
      effective_allergens: normalizeAllergenList(profile.allergens).allPreserved
    };
  }
}
