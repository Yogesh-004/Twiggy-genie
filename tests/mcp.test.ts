import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createTestContext, createTestUser, type TestContext } from './helpers.js';

const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order'
].sort();

function parseToolPayload(res: unknown): Record<string, unknown> {
  const r = res as { structuredContent?: Record<string, unknown>; content?: Array<{ type: string; text?: string }> };
  expect(r.structuredContent).toBeDefined();
  expect(Array.isArray(r.content)).toBe(true);
  const textBlock = r.content?.find((c) => c.type === 'text');
  expect(textBlock?.text).toBeTruthy();
  const parsedText = JSON.parse(textBlock!.text!) as Record<string, unknown>;
  expect(parsedText).toEqual(r.structuredContent);
  return r.structuredContent!;
}

describe('Phase 5: Independent MCP v2 Client Integration Test (/mcp)', () => {
  let ctx: TestContext;
  let server: http.Server;
  let mcpUrl: URL;

  beforeAll(async () => {
    ctx = await createTestContext();
    server = http.createServer(ctx.instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    mcpUrl = new URL(`http://127.0.0.1:${addr.port}/mcp`);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ctx.cleanup();
  });

  async function connectMcpClient(bearerToken: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${bearerToken}`
        }
      }
    });
    const client = new Client({ name: 'independent-qa-client', version: '1.0.0' });
    await client.connect(transport);
    return client;
  }

  it('rejects unauthenticated requests to /mcp with HTTP 401', async () => {
    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    expect(res.status).toBe(401);
  });

  it('rejects revoked bearer tokens with HTTP 401', async () => {
    const user = await createTestUser(ctx);
    const revoked = await ctx.instance.authService.revokeApiToken(user.user.id, user.tokenId);
    expect(revoked).toBe(true);

    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.apiToken}`
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    expect(res.status).toBe(401);
  });

  it('discovers exact 8 tools with proper annotations and executes full order lifecycle end-to-end', async () => {
    const userA = await createTestUser(ctx, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const userB = await createTestUser(ctx, { diet: 'nonveg', allergens: [], city: 'Bengaluru' });

    const clientA = await connectMcpClient(userA.apiToken);
    const clientB = await connectMcpClient(userB.apiToken);

    try {
      const list = await clientA.listTools();
      const toolNames = list.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual(EXPECTED_TOOLS);

      // Verify annotations
      const byName = new Map(list.tools.map((t) => [t.name, t]));
      expect(byName.get('search_restaurants')?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get('get_menu')?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get('view_cart')?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get('track_order')?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get('place_order')?.annotations?.destructiveHint).toBe(true);
      expect(byName.get('cancel_order')?.annotations?.destructiveHint).toBe(true);

      // 1. search_restaurants
      const sRes = await clientA.callTool({ name: 'search_restaurants', arguments: { city: 'Bengaluru', limit: 5 } });
      const sData = parseToolPayload(sRes);
      expect(sData.ok).toBe(true);
      expect((sData.restaurants as unknown[]).length).toBeGreaterThan(0);

      // 2. get_menu on R001
      const mRes = await clientA.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
      const mData = parseToolPayload(mRes);
      expect(mData.ok).toBe(true);
      const dishes = mData.dishes as Array<{ id: string; veg_type: string; allergens: string[] }>;
      expect(dishes.some((d) => d.id === 'D0001')).toBe(true);
      // Every returned dish must be veg and peanut-free
      expect(dishes.every((d) => d.veg_type === 'veg' && !d.allergens.includes('peanut'))).toBe(true);

      // 3. add_to_cart D0001 qty 1
      const aRes = await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      const aData = parseToolPayload(aRes);
      expect(aData.ok).toBe(true);
      expect((aData.cart as { item_count: number }).item_count).toBe(1);

      // 4. view_cart
      const vRes = await clientA.callTool({ name: 'view_cart', arguments: {} });
      const vData = parseToolPayload(vRes);
      expect(vData.ok).toBe(true);
      expect((vData.cart as { total_inr: number }).total_inr).toBe(343);

      // User B's cart via MCP must be empty (user isolation)
      const vB = parseToolPayload(await clientB.callTool({ name: 'view_cart', arguments: {} }));
      expect((vB.cart as { item_count: number }).item_count).toBe(0);

      // 5. preview_order
      const pRes = await clientA.callTool({ name: 'preview_order', arguments: {} });
      const pData = parseToolPayload(pRes);
      expect(pData.ok).toBe(true);
      const previewId = (pData.preview as { preview_id: string }).preview_id;
      expect(previewId).toMatch(/^prv_/);

      // 6a. place_order with confirm: false must fail
      const failPlace = await clientA.callTool({
        name: 'place_order',
        arguments: { preview_id: previewId, confirm: false }
      });
      expect(failPlace.isError).toBe(true);
      expect((parseToolPayload(failPlace).error as { code: string }).code).toBe('CONFIRMATION_REQUIRED');

      // 6b. place_order with confirm: true succeeds
      const oRes = await clientA.callTool({
        name: 'place_order',
        arguments: { preview_id: previewId, confirm: true }
      });
      const oData = parseToolPayload(oRes);
      expect(oData.ok).toBe(true);
      const orderId = (oData.order as { order_id: string; status: string }).order_id;
      expect(orderId).toMatch(/^ord_/);

      // 7. track_order by User A succeeds; by User B fails
      const tA = parseToolPayload(await clientA.callTool({ name: 'track_order', arguments: { order_id: orderId } }));
      expect((tA.order as { status: string }).status).toBe('PLACED');

      const tB = await clientB.callTool({ name: 'track_order', arguments: { order_id: orderId } });
      expect(tB.isError).toBe(true);

      // 8. cancel_order by User B fails; by User A succeeds
      const cB = await clientB.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
      expect(cB.isError).toBe(true);

      const cA = parseToolPayload(
        await clientA.callTool({ name: 'cancel_order', arguments: { order_id: orderId, reason: 'MCP test cancel' } })
      );
      expect((cA.order as { status: string }).status).toBe('CANCELLED');
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });
});
