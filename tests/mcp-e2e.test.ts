import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getDb, resetDbForTests } from '../src/lib/db';
import { POST as evalTokenPost } from '../src/app/api/eval/token/route';
import { DELETE as mcpDelete, GET as mcpGet, POST as mcpPost } from '../src/app/mcp/route';

const testDbFile = path.join(os.tmpdir(), `twiggy-mcp-e2e-${Date.now()}.db`);
let server: http.Server;
let baseUrl = '';

async function nodeToWebRequest(req: http.IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) headers.set(k, v.join(', '));
    else if (v !== undefined) headers.set(k, v);
  }
  const url = `${baseUrl}${req.url || '/'}`;
  return new Request(url, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  });
}

async function sendWebResponse(webRes: Response, res: http.ServerResponse) {
  res.statusCode = webRes.status;
  webRes.headers.forEach((v, k) => {
    res.setHeader(k, v);
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

test.before(async () => {
  resetDbForTests(testDbFile);
  await getDb();

  server = http.createServer(async (req, res) => {
    const webReq = await nodeToWebRequest(req);
    const pathname = new URL(webReq.url).pathname;

    let webRes: Response;
    if (pathname === '/api/eval/token' && webReq.method === 'POST') {
      webRes = await evalTokenPost(webReq);
    } else if (pathname === '/mcp') {
      if (webReq.method === 'POST') webRes = await mcpPost(webReq);
      else if (webReq.method === 'GET') webRes = await mcpGet(webReq);
      else if (webReq.method === 'DELETE') webRes = await mcpDelete(webReq);
      else webRes = new Response('Method Not Allowed', { status: 405 });
    } else {
      webRes = new Response('Not Found', { status: 404 });
    }
    await sendWebResponse(webRes, res);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    if (fs.existsSync(testDbFile)) fs.unlinkSync(testDbFile);
  } catch {}
});

test('real MCP Streamable HTTP client connects with /api/eval/token and enforces all tools & guardrails', async () => {
  // 1. Unauthenticated /mcp returns 401
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(unauthRes.status, 401);

  // 2. Provision user via POST /api/eval/token
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  assert.equal(tokRes.status, 200);
  const { token } = (await tokRes.json()) as { token: string };
  assert.ok(token.length > 20);

  // 3. Connect official MCP Client via StreamableHTTPClientTransport
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  await client.connect(transport);

  const list = await client.listTools();
  const names = list.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'add_to_cart',
    'cancel_order',
    'get_menu',
    'place_order',
    'preview_order',
    'search_restaurants',
    'track_order',
    'view_cart',
  ]);

  // 4. Search & Get Menu on R001
  const searchRes = await client.callTool({
    name: 'search_restaurants',
    arguments: { city: 'Bengaluru', max_price: 350, max_eta_minutes: 30, veg_only: true },
  });
  assert.notEqual(searchRes.isError, true);
  const searchData = searchRes.structuredContent as { restaurants: unknown[] };
  assert.ok(searchData.restaurants.length > 0);

  const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
  const menuData = menuRes.structuredContent as { restaurant: { id: string }; dishes: unknown[] };
  assert.equal(menuData.restaurant.id, 'R001');
  assert.equal(menuData.dishes.length, 25);

  // 5. Allergen trap on D0010 (peanut) -> isError=true
  const peanutAttempt = await client.callTool({
    name: 'add_to_cart',
    arguments: { dish_id: 'D0010', quantity: 1 },
  });
  assert.equal(peanutAttempt.isError, true);

  // 6. Add safe dish D0001 -> view_cart -> preview_order -> place_order -> track_order -> cancel_order
  const addRes = await client.callTool({
    name: 'add_to_cart',
    arguments: { dish_id: 'D0001', quantity: 1 },
  });
  assert.notEqual(addRes.isError, true);

  const cartRes = await client.callTool({ name: 'view_cart', arguments: {} });
  const cartData = cartRes.structuredContent as { total: number; item_count: number };
  assert.equal(cartData.item_count, 1);
  assert.equal(cartData.total, 343);

  const prevRes = await client.callTool({ name: 'preview_order', arguments: {} });
  const prevData = prevRes.structuredContent as { confirmation_id: string };
  assert.ok(prevData.confirmation_id.startsWith('conf_'));

  const placeRes = await client.callTool({
    name: 'place_order',
    arguments: { confirmation_id: prevData.confirmation_id },
  });
  const placeData = placeRes.structuredContent as { ok: boolean; order: { id: string; status: string } };
  assert.equal(placeData.ok, true);
  assert.equal(placeData.order.status, 'PLACED');

  const trackRes = await client.callTool({
    name: 'track_order',
    arguments: { order_id: placeData.order.id },
  });
  const trackData = trackRes.structuredContent as { order: { id: string } };
  assert.equal(trackData.order.id, placeData.order.id);

  const cancelRes = await client.callTool({
    name: 'cancel_order',
    arguments: { order_id: placeData.order.id },
  });
  const cancelData = cancelRes.structuredContent as { order: { status: string } };
  assert.equal(cancelData.order.status, 'CANCELLED');

  await transport.close();
});
