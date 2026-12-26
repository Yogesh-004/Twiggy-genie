import { z } from 'zod';
import { getIstMealPeriod, systemClock, type Clock, type MealPeriodInfo } from '../clock.js';
import type { PublicUser } from '../auth/service.js';
import type { CatalogService, SafeRestaurant } from './search.js';

export type WeatherCondition = 'hot' | 'cold' | 'rainy' | 'normal';

export type WeatherProvider = 'open-meteo' | 'met-no';

export interface WeatherSnapshot {
  temperature_c: number;
  precipitation_mm: number;
  next_3h_precip_prob_pct: number;
  weather_code: number;
  condition: WeatherCondition;
  fetched_at: string;
  source?: WeatherProvider;
}

export interface WeatherSuggestionsResult {
  enabled: boolean;
  weather_available: boolean;
  source: WeatherProvider | 'time-of-day-fallback';
  meal_period: MealPeriodInfo;
  city: string;
  weather: (WeatherSnapshot & { reason: string }) | null;
  suggestions: SafeRestaurant[];
  filter_applied: { min_spice?: number; max_spice?: number } | null;
}

// Free Open-Meteo API response schema (no API key required)
const OpenMeteoResponseSchema = z.object({
  current: z.object({
    temperature_2m: z.number().finite(),
    precipitation: z.number().finite().default(0),
    weather_code: z.number().int().default(0)
  }),
  hourly: z
    .object({
      precipitation_probability: z.array(z.number().finite().nullable()).optional()
    })
    .optional()
});

// Free MET Norway Locationforecast 2.0 response schema (no API key required; fallback when Open-Meteo returns 429 on shared cloud IPs)
const MetNoResponseSchema = z.object({
  properties: z.object({
    timeseries: z
      .array(
        z.object({
          data: z.object({
            instant: z.object({
              details: z.object({
                air_temperature: z.number().finite()
              })
            }),
            next_1_hours: z
              .object({
                summary: z.object({ symbol_code: z.string().optional() }).optional(),
                details: z.object({ precipitation_amount: z.number().finite().optional() }).optional()
              })
              .optional(),
            next_6_hours: z
              .object({
                summary: z.object({ symbol_code: z.string().optional() }).optional(),
                details: z.object({ precipitation_amount: z.number().finite().optional() }).optional()
              })
              .optional()
          })
        })
      )
      .min(1)
  })
});

function mapMetSymbolToWmoCode(symbolCode?: string): number {
  const s = (symbolCode ?? '').toLowerCase();
  if (s.includes('thunder')) return 95;
  if (s.includes('heavyrain') || s.includes('heavyrainshowers')) return 65;
  if (s.includes('rain') || s.includes('sleet') || s.includes('drizzle') || s.includes('shower')) return 61;
  return 0;
}

// WMO weather interpretation codes indicating drizzle, rain, showers, or thunderstorms
const RAINY_WMO_CODES = new Set([
  51, 53, 55, 56, 57, // drizzle
  61, 63, 65, 66, 67, // rain
  80, 81, 82,         // rain showers
  95, 96, 99          // thunderstorm
]);

export const HOT_TEMP_C = 32;
export const COLD_TEMP_C = 22;
export const RAIN_PROB_THRESHOLD_PCT = 60;
export const DEFAULT_WEATHER_TIMEOUT_MS = 8000;
export const OPEN_METEO_429_COOLDOWN_MS = 10 * 60 * 1000;

export interface WeatherFailureLog {
  provider?: WeatherProvider;
  reason: 'http_error' | 'schema_invalid' | 'timeout' | 'network_error';
  coords: string;
  elapsed_ms: number;
  status?: number;
  detail?: string;
}

export function classifyWeatherCondition(input: {
  temperatureC: number;
  precipitationMm: number;
  next3hPrecipProbPct: number;
  weatherCode: number;
}): WeatherCondition {
  if (
    input.precipitationMm > 0 ||
    RAINY_WMO_CODES.has(input.weatherCode) ||
    input.next3hPrecipProbPct >= RAIN_PROB_THRESHOLD_PCT
  ) {
    return 'rainy';
  }
  if (input.temperatureC >= HOT_TEMP_C) {
    return 'hot';
  }
  if (input.temperatureC <= COLD_TEMP_C) {
    return 'cold';
  }
  return 'normal';
}

export function describeWeatherRecommendation(
  condition: WeatherCondition,
  temperatureC: number,
  city: string,
  mealPeriod: MealPeriodInfo
): { reason: string; spiceFilter: { minSpice?: number; maxSpice?: number } | null } {
  const temp = `${temperatureC.toFixed(1)}°C`;
  const meal = mealPeriod.displayName.toLowerCase();

  if (condition === 'rainy') {
    return {
      reason: `Rainy weather (${temp}) in ${city} — prioritizing warm, comforting ${meal} picks.`,
      spiceFilter: { minSpice: 2 }
    };
  }
  if (condition === 'hot') {
    return {
      reason: `Warm weather (${temp}) in ${city} — prioritizing lighter, refreshing ${meal} picks.`,
      spiceFilter: { maxSpice: 2 }
    };
  }
  if (condition === 'cold') {
    return {
      reason: `Cool weather (${temp}) in ${city} — prioritizing warm, hearty ${meal} picks.`,
      spiceFilter: { minSpice: 3 }
    };
  }
  return {
    reason: `Pleasant weather (${temp}) in ${city} — showing top-rated safe ${meal} picks.`,
    spiceFilter: null
  };
}

interface CacheEntry {
  snapshot: WeatherSnapshot;
  expiresAtMs: number;
}

export interface WeatherServiceOptions {
  fetchFn?: typeof globalThis.fetch;
  clock?: Clock;
  ttlMs?: number;
  timeoutMs?: number;
  enabled?: boolean;
  onFailure?: (info: WeatherFailureLog) => void;
}

/**
 * Isolated Open-Meteo weather client with TTL caching, configurable timeout, and graceful fallback.
 * Never throws or blocks commerce/recommendation endpoints when weather is unavailable.
 */
export class WeatherService {
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly clock: Clock;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly enabled: boolean;
  private readonly onFailure: (info: WeatherFailureLog) => void;
  private readonly cache = new Map<string, CacheEntry>();
  private openMeteoCooldownUntilMs = 0;

  constructor(options: WeatherServiceOptions = {}) {
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.clock = options.clock ?? systemClock;
    this.ttlMs = options.ttlMs ?? 30 * 60 * 1000; // 30 minutes
    this.timeoutMs = options.timeoutMs ?? DEFAULT_WEATHER_TIMEOUT_MS; // 8 seconds
    this.enabled = options.enabled ?? true;
    this.onFailure =
      options.onFailure ??
      ((info) => {
        if (process.env.NODE_ENV !== 'test') {
          console.warn('[weather] Open-Meteo fetch failed:', JSON.stringify(info));
        }
      });
  }

  private cacheKey(lat: number, lng: number): string {
    return `${lat.toFixed(2)},${lng.toFixed(2)}`;
  }

  clearCache(): void {
    this.cache.clear();
  }

  private async fetchOpenMeteo(
    coords: { lat: number; lng: number },
    key: string
  ): Promise<WeatherSnapshot | null> {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${encodeURIComponent(coords.lat.toFixed(4))}` +
      `&longitude=${encodeURIComponent(coords.lng.toFixed(4))}` +
      `&current=temperature_2m,precipitation,weather_code` +
      `&hourly=precipitation_probability` +
      `&forecast_hours=3` +
      `&timezone=Asia%2FKolkata`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedMs = Date.now();

    try {
      const res = await this.fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) {
        if (res.status === 429) {
          this.openMeteoCooldownUntilMs = this.clock.nowMs() + OPEN_METEO_429_COOLDOWN_MS;
        }
        this.onFailure({
          provider: 'open-meteo',
          reason: 'http_error',
          coords: key,
          elapsed_ms: Date.now() - startedMs,
          status: res.status
        });
        return null;
      }

      const raw = await res.json();
      const parsed = OpenMeteoResponseSchema.safeParse(raw);
      if (!parsed.success) {
        this.onFailure({
          provider: 'open-meteo',
          reason: 'schema_invalid',
          coords: key,
          elapsed_ms: Date.now() - startedMs,
          detail: parsed.error.issues.map((i) => `${i.path.join('.')}:${i.code}`).join(',').slice(0, 160)
        });
        return null;
      }

      const tempC = parsed.data.current.temperature_2m;
      const precipMm = parsed.data.current.precipitation;
      const wmoCode = parsed.data.current.weather_code;
      const probs = (parsed.data.hourly?.precipitation_probability ?? []).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v)
      );
      const next3hProb = probs.length > 0 ? Math.max(...probs.slice(0, 3)) : 0;

      return {
        temperature_c: Number(tempC.toFixed(1)),
        precipitation_mm: Number(precipMm.toFixed(2)),
        next_3h_precip_prob_pct: Math.round(next3hProb),
        weather_code: wmoCode,
        condition: classifyWeatherCondition({
          temperatureC: tempC,
          precipitationMm: precipMm,
          next3hPrecipProbPct: next3hProb,
          weatherCode: wmoCode
        }),
        fetched_at: this.clock.now().toISOString(),
        source: 'open-meteo'
      };
    } catch (err) {
      const isTimeout =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const errName = err instanceof Error ? err.name : 'Error';
      const errMsg = err instanceof Error ? err.message.slice(0, 120) : 'Unknown error';
      this.onFailure({
        provider: 'open-meteo',
        reason: isTimeout ? 'timeout' : 'network_error',
        coords: key,
        elapsed_ms: Date.now() - startedMs,
        detail: isTimeout ? `exceeded_${this.timeoutMs}ms` : `${errName}:${errMsg}`
      });
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async fetchMetNo(
    coords: { lat: number; lng: number },
    key: string
  ): Promise<WeatherSnapshot | null> {
    const url =
      `https://api.met.no/weatherapi/locationforecast/2.0/compact` +
      `?lat=${encodeURIComponent(coords.lat.toFixed(4))}` +
      `&lon=${encodeURIComponent(coords.lng.toFixed(4))}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedMs = Date.now();

    try {
      const res = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'TwiggyGenie/1.0 (+https://github.com/Yogesh-004/Twiggy-genie)'
        },
        signal: controller.signal
      });
      if (!res.ok) {
        this.onFailure({
          provider: 'met-no',
          reason: 'http_error',
          coords: key,
          elapsed_ms: Date.now() - startedMs,
          status: res.status
        });
        return null;
      }

      const raw = await res.json();
      const parsed = MetNoResponseSchema.safeParse(raw);
      if (!parsed.success) {
        this.onFailure({
          provider: 'met-no',
          reason: 'schema_invalid',
          coords: key,
          elapsed_ms: Date.now() - startedMs,
          detail: parsed.error.issues.map((i) => `${i.path.join('.')}:${i.code}`).join(',').slice(0, 160)
        });
        return null;
      }

      const first = parsed.data.properties.timeseries[0];
      if (!first) return null;
      const tempC = first.data.instant.details.air_temperature;
      const precipMm = first.data.next_1_hours?.details?.precipitation_amount ?? 0;
      const symbolCode =
        first.data.next_1_hours?.summary?.symbol_code ?? first.data.next_6_hours?.summary?.symbol_code;
      const wmoCode = mapMetSymbolToWmoCode(symbolCode);
      const next6hPrecip = first.data.next_6_hours?.details?.precipitation_amount ?? 0;
      const next3hProb = precipMm > 0 ? 80 : next6hPrecip >= 0.5 ? 65 : 0;

      return {
        temperature_c: Number(tempC.toFixed(1)),
        precipitation_mm: Number(precipMm.toFixed(2)),
        next_3h_precip_prob_pct: next3hProb,
        weather_code: wmoCode,
        condition: classifyWeatherCondition({
          temperatureC: tempC,
          precipitationMm: precipMm,
          next3hPrecipProbPct: next3hProb,
          weatherCode: wmoCode
        }),
        fetched_at: this.clock.now().toISOString(),
        source: 'met-no'
      };
    } catch (err) {
      const isTimeout =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const errName = err instanceof Error ? err.name : 'Error';
      const errMsg = err instanceof Error ? err.message.slice(0, 120) : 'Unknown error';
      this.onFailure({
        provider: 'met-no',
        reason: isTimeout ? 'timeout' : 'network_error',
        coords: key,
        elapsed_ms: Date.now() - startedMs,
        detail: isTimeout ? `exceeded_${this.timeoutMs}ms` : `${errName}:${errMsg}`
      });
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async getCurrentWeather(coords: { lat: number; lng: number }): Promise<WeatherSnapshot | null> {
    if (!this.enabled) return null;
    if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;

    const key = this.cacheKey(coords.lat, coords.lng);
    const nowMs = this.clock.nowMs();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.snapshot;
    }

    let snapshot: WeatherSnapshot | null = null;
    if (nowMs >= this.openMeteoCooldownUntilMs) {
      snapshot = await this.fetchOpenMeteo(coords, key);
    }
    if (!snapshot) {
      snapshot = await this.fetchMetNo(coords, key);
    }
    if (!snapshot) return null;

    this.cache.set(key, { snapshot, expiresAtMs: nowMs + this.ttlMs });
    return snapshot;
  }

  /**
   * Builds optional weather-aware, safety-filtered suggestions without altering existing APIs.
   * Always enforces the user's diet, allergens, budget, city, open status, and IST meal period.
   */
  async getSuggestions(params: {
    user: PublicUser;
    catalog: CatalogService;
    limit?: number;
    enforceHours?: boolean;
  }): Promise<WeatherSuggestionsResult> {
    const { user, catalog } = params;
    const limit = Math.min(Math.max(params.limit ?? 4, 1), 12);
    const mealPeriod = getIstMealPeriod(this.clock.now());
    const explicitLoc =
      user.addressLat !== null && user.addressLng !== null
        ? { lat: user.addressLat, lng: user.addressLng }
        : null;
    const dest = await catalog.resolveDestination(user.city, explicitLoc);

    const weather =
      this.enabled && dest ? await this.getCurrentWeather(dest) : null;

    if (!weather) {
      const fallbackRes = await catalog.searchRestaurants(user, {
        city: user.city,
        limit,
        enforceHours: params.enforceHours ?? false
      });
      return {
        enabled: this.enabled,
        weather_available: false,
        source: 'time-of-day-fallback',
        meal_period: mealPeriod,
        city: user.city,
        weather: null,
        suggestions: fallbackRes.restaurants,
        filter_applied: null
      };
    }

    const { reason, spiceFilter } = describeWeatherRecommendation(
      weather.condition,
      weather.temperature_c,
      user.city,
      mealPeriod
    );

    let searchRes = await catalog.searchRestaurants(user, {
      city: user.city,
      minSpice: spiceFilter?.minSpice,
      maxSpice: spiceFilter?.maxSpice,
      limit,
      enforceHours: params.enforceHours ?? false
    });

    let appliedFilter: { min_spice?: number; max_spice?: number } | null = spiceFilter
      ? {
          ...(spiceFilter.minSpice !== undefined ? { min_spice: spiceFilter.minSpice } : {}),
          ...(spiceFilter.maxSpice !== undefined ? { max_spice: spiceFilter.maxSpice } : {})
        }
      : null;

    // If weather spice filter yields zero matches for a strict user profile, safely fall back to normal safe ranking.
    if (searchRes.restaurants.length === 0 && spiceFilter) {
      searchRes = await catalog.searchRestaurants(user, {
        city: user.city,
        limit,
        enforceHours: params.enforceHours ?? false
      });
      appliedFilter = null;
    }

    return {
      enabled: this.enabled,
      weather_available: true,
      source: weather.source ?? 'open-meteo',
      meal_period: mealPeriod,
      city: user.city,
      weather: { ...weather, reason },
      suggestions: searchRes.restaurants,
      filter_applied: appliedFilter
    };
  }
}
