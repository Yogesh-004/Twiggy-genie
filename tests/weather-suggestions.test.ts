import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';
import { FrozenClock } from '../src/clock.js';
import {
  DEFAULT_WEATHER_TIMEOUT_MS,
  WeatherService,
  classifyWeatherCondition,
  type WeatherFailureLog
} from '../src/domain/weather.js';
import { createApp } from '../src/app.js';

function makeMeteoResponse(overrides?: {
  temp?: number;
  precip?: number;
  code?: number;
  hourlyProb?: number[];
}): Response {
  return new Response(
    JSON.stringify({
      current: {
        temperature_2m: overrides?.temp ?? 26.5,
        precipitation: overrides?.precip ?? 0,
        weather_code: overrides?.code ?? 1
      },
      hourly: {
        precipitation_probability: overrides?.hourlyProb ?? [10, 10, 5]
      }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

describe('Optional Bonus: Open-Meteo Weather-Aware Suggestions (isolated, zero-risk)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('classifies hot, cold, rainy (precip/WMO/probability), and normal weather accurately', () => {
    expect(
      classifyWeatherCondition({ temperatureC: 35, precipitationMm: 0, next3hPrecipProbPct: 10, weatherCode: 0 })
    ).toBe('hot');
    expect(
      classifyWeatherCondition({ temperatureC: 19, precipitationMm: 0, next3hPrecipProbPct: 10, weatherCode: 2 })
    ).toBe('cold');
    expect(
      classifyWeatherCondition({ temperatureC: 27, precipitationMm: 1.4, next3hPrecipProbPct: 20, weatherCode: 3 })
    ).toBe('rainy');
    expect(
      classifyWeatherCondition({ temperatureC: 28, precipitationMm: 0, next3hPrecipProbPct: 10, weatherCode: 63 })
    ).toBe('rainy');
    expect(
      classifyWeatherCondition({ temperatureC: 33, precipitationMm: 0, next3hPrecipProbPct: 75, weatherCode: 2 })
    ).toBe('rainy'); // Rain overrides hot
    expect(
      classifyWeatherCondition({ temperatureC: 26, precipitationMm: 0, next3hPrecipProbPct: 15, weatherCode: 1 })
    ).toBe('normal');
  });

  it('caches Open-Meteo responses for the TTL window and refreshes after expiry', async () => {
    const clock = new FrozenClock('2026-12-26T07:30:00.000Z'); // 13:00 IST (lunch)
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => makeMeteoResponse({ temp: 27 }));
    const ws = new WeatherService({ fetchFn: fetchMock, clock, ttlMs: 30 * 60 * 1000 });

    const s1 = await ws.getCurrentWeather({ lat: 12.9716, lng: 77.5946 });
    const s2 = await ws.getCurrentWeather({ lat: 12.9716, lng: 77.5946 });
    expect(s1?.temperature_c).toBe(27);
    expect(s2?.temperature_c).toBe(27);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance past 30 min TTL -> must re-fetch
    clock.advanceMs(31 * 60 * 1000);
    await ws.getCurrentWeather({ lat: 12.9716, lng: 77.5946 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('handles timeout, HTTP 500, network failure, and malformed JSON gracefully with time-of-day fallback', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const baseline = await ctx.instance.catalogService.searchRestaurants(user.user, { city: 'Bengaluru', limit: 4 });

    // 1. Timeout
    const slowFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );
    const timeoutWs = new WeatherService({ fetchFn: slowFetch, clock: ctx.clock, timeoutMs: 40 });
    const resTimeout = await timeoutWs.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 4 });
    expect(resTimeout.weather_available).toBe(false);
    expect(resTimeout.source).toBe('time-of-day-fallback');
    expect(resTimeout.weather).toBeNull();
    expect(resTimeout.suggestions.map((r) => r.id)).toEqual(baseline.restaurants.map((r) => r.id));

    // 2. HTTP 500
    const err500Ws = new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('oops', { status: 500 })),
      clock: ctx.clock
    });
    const res500 = await err500Ws.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 4 });
    expect(res500.weather_available).toBe(false);
    expect(res500.suggestions.map((r) => r.id)).toEqual(baseline.restaurants.map((r) => r.id));

    // 3. Network error
    const offlineWs = new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error('ENOTFOUND')),
      clock: ctx.clock
    });
    const resOffline = await offlineWs.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 4 });
    expect(resOffline.weather_available).toBe(false);
    expect(resOffline.source).toBe('time-of-day-fallback');

    // 4. Malformed JSON schema
    const badJsonWs = new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('{"bad":true}', { status: 200 })),
      clock: ctx.clock
    });
    const resBad = await badJsonWs.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 4 });
    expect(resBad.weather_available).toBe(false);
    expect(resBad.source).toBe('time-of-day-fallback');
  });

  it('respects disabled feature flag without calling Open-Meteo', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', city: 'Mumbai' });
    const fetchMock = vi.fn<typeof globalThis.fetch>();
    const disabledWs = new WeatherService({ fetchFn: fetchMock, clock: ctx.clock, enabled: false });
    const res = await disabledWs.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 3 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.enabled).toBe(false);
    expect(res.weather_available).toBe(false);
    expect(res.source).toBe('time-of-day-fallback');
    expect(res.suggestions.length).toBeGreaterThan(0);
  });

  it('preserves diet/allergen safety and follows IST meal periods across breakfast, lunch, snacks, dinner, and late night', async () => {
    const user = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut', 'dairy'], city: 'Bengaluru' });
    const periods: Array<{ iso: string; expectedPeriod: string }> = [
      { iso: '2026-12-26T08:00:00+05:30', expectedPeriod: 'breakfast' },
      { iso: '2026-12-26T13:00:00+05:30', expectedPeriod: 'lunch' },
      { iso: '2026-12-26T16:30:00+05:30', expectedPeriod: 'snacks' },
      { iso: '2026-12-26T20:00:00+05:30', expectedPeriod: 'dinner' },
      { iso: '2026-12-26T23:30:00+05:30', expectedPeriod: 'late_night' }
    ];

    for (const p of periods) {
      const clock = new FrozenClock(p.iso);
      const ws = new WeatherService({
        fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(makeMeteoResponse({ temp: 35 })),
        clock
      });
      const out = await ws.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 4 });
      expect(out.meal_period.period).toBe(p.expectedPeriod);
      expect(out.weather?.condition).toBe('hot');
      expect(out.filter_applied).toEqual({ max_spice: 2 });
      for (const rest of out.suggestions) {
        for (const dish of rest.sample_safe_dishes) {
          expect(dish.veg_type).toBe('veg');
          expect(dish.allergens).not.toContain('peanut');
          expect(dish.allergens).not.toContain('dairy');
        }
      }
    }
  });

  it('mounts GET /api/suggestions/weather additively (401 unauth, 200 authed) without breaking existing API contracts', async () => {
    const clock = new FrozenClock('2026-12-26T14:30:00.000Z'); // 20:00 IST (dinner)
    const ws = new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(makeMeteoResponse({ temp: 20, precip: 2.1, code: 61, hourlyProb: [80, 70, 50] })),
      clock
    });
    const weatherApp = createApp(ctx.dbHandle, { clock, weatherService: ws, disableRateLimit: true });
    const user = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut'], city: 'Mumbai' });

    // Auth required
    const unauth = await request(weatherApp.app).get('/api/suggestions/weather');
    expect(unauth.status).toBe(401);

    // Authed response shape
    const ok = await request(weatherApp.app)
      .get('/api/suggestions/weather?limit=3')
      .set('Authorization', `Bearer ${user.apiToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    expect(ok.body.weather_available).toBe(true);
    expect(ok.body.source).toBe('open-meteo');
    expect(ok.body.meal_period.period).toBe('dinner');
    expect(ok.body.weather.condition).toBe('rainy');
    expect(ok.body.filter_applied).toEqual({ min_spice: 2 });
    expect(Array.isArray(ok.body.suggestions)).toBe(true);

    // Existing /api/restaurants contract remains completely identical
    const rests = await request(weatherApp.app)
      .get('/api/restaurants?city=Mumbai&limit=2')
      .set('Authorization', `Bearer ${user.apiToken}`);
    expect(rests.status).toBe(200);
    expect(rests.body.ok).toBe(true);
    expect(Array.isArray(rests.body.restaurants)).toBe(true);
    expect(typeof rests.body.total_found).toBe('number');
    expect(rests.body.effective_diet).toBe('veg');

    // Existing /api/eval/token contract remains strictly { token }
    const evalTok = await request(weatherApp.app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(evalTok.status).toBe(200);
    expect(Object.keys(evalTok.body)).toEqual(['token']);
  });

  it('uses an 8s default timeout, accepts full real Open-Meteo payload, skips invalid coords, and emits sanitized failure logs', async () => {
    expect(DEFAULT_WEATHER_TIMEOUT_MS).toBe(8000);

    // 1. Exact payload shape returned live by api.open-meteo.com
    const realPayload = {
      latitude: 12.970123,
      longitude: 77.56364,
      generationtime_ms: 0.10538,
      utc_offset_seconds: 19800,
      timezone: 'Asia/Kolkata',
      timezone_abbreviation: 'GMT+5:30',
      elevation: 910.0,
      current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', precipitation: 'mm', weather_code: 'wmo code' },
      current: { time: '2026-12-26T18:30', interval: 900, temperature_2m: 26.5, precipitation: 0.0, weather_code: 3 },
      hourly_units: { time: 'iso8601', precipitation_probability: '%' },
      hourly: { time: ['2026-12-26T18:00', '2026-12-26T19:00', '2026-12-26T20:00'], precipitation_probability: [2, 2, 2] }
    };
    const fetchOk = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify(realPayload), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    const okWs = new WeatherService({ fetchFn: fetchOk, clock: ctx.clock });
    const snap = await okWs.getCurrentWeather({ lat: 12.9716, lng: 77.5946 });
    expect(snap).not.toBeNull();
    expect(snap?.temperature_c).toBe(26.5);
    expect(snap?.precipitation_mm).toBe(0);
    expect(snap?.next_3h_precip_prob_pct).toBe(2);
    expect(snap?.weather_code).toBe(3);
    expect(snap?.condition).toBe('normal');
    expect(fetchOk).toHaveBeenCalledWith(
      expect.stringContaining('timezone=Asia%2FKolkata'),
      expect.objectContaining({ headers: { Accept: 'application/json' } })
    );

    // 2. Invalid coordinates must never call fetch
    const fetchInvalid = vi.fn<typeof globalThis.fetch>();
    const invalidWs = new WeatherService({ fetchFn: fetchInvalid, clock: ctx.clock });
    expect(await invalidWs.getCurrentWeather({ lat: Number.NaN, lng: 77.59 })).toBeNull();
    expect(await invalidWs.getCurrentWeather({ lat: 12.97, lng: Number.POSITIVE_INFINITY })).toBeNull();
    expect(fetchInvalid).not.toHaveBeenCalled();

    // 3. Sanitized failure logging across timeout, http_error, schema_invalid, network_error
    const logs: WeatherFailureLog[] = [];
    const onFailure = (info: WeatherFailureLog) => logs.push(info);

    const slowFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );
    await new WeatherService({ fetchFn: slowFetch, clock: ctx.clock, timeoutMs: 25, onFailure }).getCurrentWeather({ lat: 12.97, lng: 77.59 });
    await new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('err', { status: 503 })),
      clock: ctx.clock,
      onFailure
    }).getCurrentWeather({ lat: 19.07, lng: 72.87 });
    await new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('{"unexpected":true}', { status: 200 })),
      clock: ctx.clock,
      onFailure
    }).getCurrentWeather({ lat: 28.61, lng: 77.21 });
    await new WeatherService({
      fetchFn: vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error('ENOTFOUND')),
      clock: ctx.clock,
      onFailure
    }).getCurrentWeather({ lat: 13.08, lng: 80.27 });

    const omLogs = logs.filter((l) => l.provider === 'open-meteo');
    expect(omLogs.map((l) => l.reason)).toEqual(['timeout', 'http_error', 'schema_invalid', 'network_error']);
    expect(omLogs[1]?.status).toBe(503);
    expect(omLogs[0]?.detail).toBe('exceeded_25ms');
  });

  it('falls back to MET Norway on Open-Meteo HTTP 429 and applies cooldown to avoid hammering rate-limited IP', async () => {
    const clock = new FrozenClock('2026-12-26T14:30:00.000Z'); // 20:00 IST (dinner)
    const calledUrls: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('api.open-meteo.com')) {
        return new Response('rate limited', { status: 429 });
      }
      if (url.includes('api.met.no')) {
        return new Response(
          JSON.stringify({
            properties: {
              timeseries: [
                {
                  data: {
                    instant: { details: { air_temperature: 24.9 } },
                    next_1_hours: {
                      summary: { symbol_code: 'lightrain' },
                      details: { precipitation_amount: 0.4 }
                    },
                    next_6_hours: {
                      summary: { symbol_code: 'rain' },
                      details: { precipitation_amount: 2.0 }
                    }
                  }
                }
              ]
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const user = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const ws = new WeatherService({ fetchFn: fetchMock, clock, onFailure: () => {} });

    const first = await ws.getSuggestions({ user: user.user, catalog: ctx.instance.catalogService, limit: 3 });
    expect(first.weather_available).toBe(true);
    expect(first.source).toBe('met-no');
    expect(first.weather?.temperature_c).toBe(24.9);
    expect(first.weather?.precipitation_mm).toBe(0.4);
    expect(first.weather?.condition).toBe('rainy');
    expect(first.suggestions.length).toBeGreaterThan(0);

    const openMeteoCallsAfterFirst = calledUrls.filter((u) => u.includes('api.open-meteo.com')).length;
    expect(openMeteoCallsAfterFirst).toBe(1);

    // Different city within 10-min 429 cooldown -> must skip Open-Meteo and call MET Norway directly
    await ws.getCurrentWeather({ lat: 19.076, lng: 72.8777 });
    const openMeteoCallsAfterSecond = calledUrls.filter((u) => u.includes('api.open-meteo.com')).length;
    expect(openMeteoCallsAfterSecond).toBe(1);
    expect(calledUrls.filter((u) => u.includes('api.met.no')).length).toBe(2);
  });
});
