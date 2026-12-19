import { Router, type NextFunction, type Request, type Response } from 'express';
import type { EventBus } from '../../services/index.js';
import type { BookingStore } from '../../storage/index.js';

export function createSystemRouter(store: BookingStore, eventBus: EventBus): Router {
  const router = Router();

  router.get('/favicon.ico', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  router.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [bookings, deliveries] = await Promise.all([
        store.listBookings(),
        store.listDeliveries(),
      ]);

      const pendingCount = deliveries.filter((d) => d.status !== 'DELIVERED').length;
      const deliveredCount = deliveries.filter((d) => d.status === 'DELIVERED').length;
      const stalledCount = deliveries.filter((d) => d.stalled && d.status !== 'DELIVERED').length;

      res.status(200).json({
        status: 'ok',
        uptimeSeconds: Math.round(process.uptime()),
        metrics: {
          totalBookings: bookings.length,
          totalDeliveries: deliveries.length,
          pendingDeliveries: pendingCount,
          deliveredCount,
          stalledDeliveries: stalledCount,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/events/recent', (_req: Request, res: Response) => {
    res.status(200).json({ events: eventBus.getRecentEvents() });
  });

  router.get('/api/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15000);
    heartbeat.unref?.();

    const unsubscribe = eventBus.subscribe((event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  return router;
}
