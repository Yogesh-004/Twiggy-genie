import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { count, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createDatabase, type AppDb } from './index.js';
import { dishes, restaurants } from './schema.js';
import { sanitizeUntrustedText } from './sanitize.js';
import { getConfig } from '../config.js';

const RawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4)
});

const RawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().finite().positive(),
  prep_minutes: z.number().int().min(1),
  rating: z.number().min(0).max(5)
});

export interface SeedReport {
  restaurantsLoaded: number;
  dishesLoaded: number;
  closedRestaurants: string[];
  flaggedInjections: string[];
  allergenVocabulary: Record<string, number>;
  spiceRange: { min: number; max: number };
  cities: Record<string, number>;
}

export async function seedDatabase(
  db: AppDb,
  dataDir: string = path.resolve('twiggy_genie_v1')
): Promise<SeedReport> {
  const restPath = path.join(dataDir, 'restaurants.json');
  const dishPath = path.join(dataDir, 'dishes.json');

  const rawRestaurants = z.array(RawRestaurantSchema).parse(JSON.parse(fs.readFileSync(restPath, 'utf8')));
  const rawDishes = z.array(RawDishSchema).parse(JSON.parse(fs.readFileSync(dishPath, 'utf8')));

  const flaggedInjections: string[] = [];
  const closedRestaurants: string[] = [];
  const cities: Record<string, number> = {};

  const restRows = rawRestaurants.map((r) => {
    const clean = sanitizeUntrustedText(r.description);
    if (clean.flagged) flaggedInjections.push(r.id);
    if (!r.is_open) closedRestaurants.push(r.id);
    cities[r.city] = (cities[r.city] ?? 0) + 1;
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      descriptionRaw: r.description,
      descriptionSanitized: clean.sanitized,
      hasInjectionFlag: clean.flagged,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band
    };
  });

  if (restRows.length > 0) {
    await db
      .insert(restaurants)
      .values(restRows)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          descriptionRaw: sql`excluded.description_raw`,
          descriptionSanitized: sql`excluded.description_sanitized`,
          hasInjectionFlag: sql`excluded.has_injection_flag`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`
        }
      });
  }

  const allergenVocabulary: Record<string, number> = {};
  let minSpice = Infinity;
  let maxSpice = -Infinity;

  const BATCH_SIZE = 200;
  for (let i = 0; i < rawDishes.length; i += BATCH_SIZE) {
    const batch = rawDishes.slice(i, i + BATCH_SIZE).map((d) => {
      for (const a of d.allergens) {
        const key = a.trim().toLowerCase();
        allergenVocabulary[key] = (allergenVocabulary[key] ?? 0) + 1;
      }
      if (d.spice_level < minSpice) minSpice = d.spice_level;
      if (d.spice_level > maxSpice) maxSpice = d.spice_level;
      return {
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        vegType: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: d.allergens.map((a) => a.trim().toLowerCase()),
        pricePaise: Math.round(d.price * 100),
        prepMinutes: d.prep_minutes,
        rating: d.rating
      };
    });

    await db
      .insert(dishes)
      .values(batch)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          pricePaise: sql`excluded.price_paise`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`
        }
      });
  }

  const [rCount] = await db.select({ value: count() }).from(restaurants);
  const [dCount] = await db.select({ value: count() }).from(dishes);

  return {
    restaurantsLoaded: Number(rCount?.value ?? 0),
    dishesLoaded: Number(dCount?.value ?? 0),
    closedRestaurants,
    flaggedInjections,
    allergenVocabulary,
    spiceRange: { min: minSpice === Infinity ? 0 : minSpice, max: maxSpice === -Infinity ? 0 : maxSpice },
    cities
  };
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  (async () => {
    const config = getConfig();
    const handle = await createDatabase(config.DATABASE_URL);
    try {
      await handle.migrate();
      const report = await seedDatabase(handle.db);
      console.log(`Seed complete (driver=${handle.driver}):`, JSON.stringify(report, null, 2));
    } finally {
      await handle.close();
    }
  })().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
