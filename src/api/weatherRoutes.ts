import { Router } from 'express';
import { AuthService } from '../auth/service.js';
import { createAuthMiddleware } from '../auth/middleware.js';
import type { DomainDeps } from '../mcp/tools.js';
import type { WeatherService } from '../domain/weather.js';

/**
 * Isolated additive bonus routes.
 * Existing REST contracts in src/api/routes.ts are intentionally untouched.
 */
export function createBonusRouter(params: {
  authService: AuthService;
  deps: DomainDeps;
  weatherService: WeatherService;
}) {
  const { authService, deps, weatherService } = params;
  const { requireAuth } = createAuthMiddleware(authService);
  const router = Router();

  // Optional weather-aware meal suggestions (Open-Meteo, cached, graceful time-of-day fallback).
  router.get('/suggestions/weather', requireAuth, async (req, res, next) => {
    try {
      const rawLimit = req.query.limit;
      const limit = rawLimit !== undefined ? Number(rawLimit) : 4;
      const safeLimit = Number.isFinite(limit) ? Math.min(Math.max(Math.round(limit), 1), 12) : 4;

      const result = await weatherService.getSuggestions({
        user: req.auth!.user,
        catalog: deps.catalog,
        limit: safeLimit,
        enforceHours: deps.enforceHours
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
