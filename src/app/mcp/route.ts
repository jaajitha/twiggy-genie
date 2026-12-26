import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authenticateRequest } from '@/lib/auth';
import { createTwiggyMcpServer } from '@/lib/mcp-server';

export const dynamic = 'force-dynamic';

function corsHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version, Last-Event-ID',
    ...extra,
  };
}

function unauthorizedResponse(): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message:
          'Unauthorized: Valid Bearer token required. Obtain a test token via POST /api/eval/token or sign in.',
      },
      id: null,
    }),
    {
      status: 401,
      headers: corsHeaders({
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer',
      }),
    }
  );
}

function normalizeMcpRequest(req: Request): { normalizedReq: Request; preferJson: boolean } {
  const accept = req.headers.get('accept') || '';
  const clientAcceptsSse = accept.includes('text/event-stream');
  if (req.method === 'POST' && (!accept.includes('application/json') || !clientAcceptsSse)) {
    const headers = new Headers(req.headers);
    headers.set('accept', 'application/json, text/event-stream');
    return {
      normalizedReq: new Request(req.url, {
        method: req.method,
        headers,
        body: req.body,
        // @ts-expect-error duplex required in Node fetch Request body forwarding
        duplex: 'half',
      }),
      preferJson: true,
    };
  }
  return { normalizedReq: req, preferJson: !clientAcceptsSse };
}

async function handleMcp(req: Request): Promise<Response> {
  const user = await authenticateRequest(req);
  if (!user) {
    return unauthorizedResponse();
  }

  const { normalizedReq, preferJson } = normalizeMcpRequest(req);
  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: preferJson,
  });

  try {
    await server.connect(transport);
    const res = await transport.handleRequest(normalizedReq);
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version');
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  } finally {
    // Wait: for SSE streams, closing server immediately could abort unread stream!
    // For JSON responses, close safely; for SSE streams, let stream finish cleanly.
    if (preferJson) {
      await server.close().catch(() => {});
    }
  }
}

export async function POST(req: Request): Promise<Response> {
  return handleMcp(req);
}

export async function GET(req: Request): Promise<Response> {
  const user = await authenticateRequest(req);
  if (!user) {
    return unauthorizedResponse();
  }
  // Stateless Streamable HTTP endpoint metadata / method guidance
  const accept = req.headers.get('accept') || '';
  if (accept.includes('text/event-stream')) {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Stateless Streamable HTTP MCP server: send JSON-RPC requests via POST /mcp.',
        },
        id: null,
      }),
      { status: 405, headers: corsHeaders({ 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' }) }
    );
  }
  return new Response(
    JSON.stringify({
      name: 'twiggy-genie-mcp',
      transport: 'streamable-http',
      endpoint: '/mcp',
      authenticated_user: {
        id: user.id,
        city: user.city,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.budget,
      },
      tools: [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ],
    }),
    { status: 200, headers: corsHeaders({ 'Content-Type': 'application/json' }) }
  );
}

export async function DELETE(req: Request): Promise<Response> {
  const user = await authenticateRequest(req);
  if (!user) return unauthorizedResponse();
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
