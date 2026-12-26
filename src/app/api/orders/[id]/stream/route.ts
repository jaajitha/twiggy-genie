import { authenticateRequest } from '@/lib/auth';
import { trackOrder } from '@/lib/commerce';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let lastStatus = '';
      let lastTimelineLen = -1;
      let ticks = 0;

      const sendEvent = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const poll = async () => {
        try {
          const order = await trackOrder(user, id);
          if (order.status !== lastStatus || order.timeline.length !== lastTimelineLen) {
            lastStatus = order.status;
            lastTimelineLen = order.timeline.length;
            sendEvent('order', order);
          } else {
            sendEvent('heartbeat', { status: order.status, ts: Date.now() });
          }
          if (order.status === 'DELIVERED' || order.status === 'CANCELLED' || ticks >= 45) {
            clearInterval(timer);
            controller.close();
          }
        } catch (err) {
          sendEvent('error', { message: err instanceof Error ? err.message : 'Stream error' });
          clearInterval(timer);
          controller.close();
        }
        ticks += 1;
      };

      await poll();
      const timer = setInterval(poll, 2000);
      req.signal.addEventListener('abort', () => {
        clearInterval(timer);
        try {
          controller.close();
        } catch {}
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
