import { count } from 'drizzle-orm';
import { getConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { dishes, restaurants } from './db/schema.js';
import { createApp } from './app.js';
import { OrderSimulator } from './sim/orderSimulator.js';

async function main() {
  const config = getConfig();
  const dbHandle = await createDatabase(config.DATABASE_URL);
  await dbHandle.migrate();

  // Fast-path startup check: skip full 3,120-row upsert when dataset is already seeded
  // (avoids 20-30s cold-start 502s on Render Free wake-up). Manual `pnpm run db:seed` still forces upsert.
  const [[rRow], [dRow]] = await Promise.all([
    dbHandle.db.select({ value: count() }).from(restaurants),
    dbHandle.db.select({ value: count() }).from(dishes)
  ]);
  const existingRests = Number(rRow?.value ?? 0);
  const existingDishes = Number(dRow?.value ?? 0);

  if (existingRests >= 120 && existingDishes >= 3000) {
    console.log(
      `[twiggy-genie] DB ready (driver=${dbHandle.driver}, restaurants=${existingRests}, dishes=${existingDishes}, seed=skipped)`
    );
  } else {
    const report = await seedDatabase(dbHandle.db);
    console.log(
      `[twiggy-genie] DB ready (driver=${dbHandle.driver}, restaurants=${report.restaurantsLoaded}, dishes=${report.dishesLoaded}, injectionsFlagged=${report.flaggedInjections.length}, seed=applied)`
    );
  }

  const { app, orderService } = createApp(dbHandle);
  const simulator = new OrderSimulator(orderService, 5000);
  simulator.start();

  const server = app.listen(config.PORT, '0.0.0.0', () => {
    console.log(
      `[twiggy-genie] API listening on http://localhost:${config.PORT} (MCP at /mcp, llm=${config.googleApiKey ? config.MODEL_ID : 'deterministic-fallback'})`
    );
  });

  const shutdown = async () => {
    simulator.stop();
    server.close();
    await dbHandle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[twiggy-genie] Fatal startup error:', err);
  process.exit(1);
});
