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
      let closed = false;
      let timer: ReturnType<typeof setInterval> | null = null;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
        try {
          controller.close();
        } catch {}
      };

      const sendEvent = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closeStream();
        }
      };

      const poll = async () => {
        if (closed) return;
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
            closeStream();
          }
        } catch (err) {
          sendEvent('error', { message: err instanceof Error ? err.message : 'Stream error' });
          closeStream();
        }
        ticks += 1;
      };

      await poll();
      if (!closed) {
        timer = setInterval(poll, 2000);
      }
      req.signal.addEventListener('abort', () => {
        closeStream();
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
