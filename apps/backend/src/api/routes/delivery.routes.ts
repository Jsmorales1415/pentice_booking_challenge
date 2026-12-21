import { Router, type NextFunction, type Request, type Response } from 'express';
import { acknowledgeDeliverySchema } from '@booking-challenge/shared';
import type { BookingService } from '../../services/index.js';

export function createDeliveryRouter(bookingService: BookingService): Router {
  const router = Router();

  router.get('/api/deliveries', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const deliveries = await bookingService.listDeliveries();
      res.status(200).json({ deliveries });
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/deliveries/:deliveryId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const delivery = await bookingService.getDeliveryById(String(req.params.deliveryId));
      res.status(200).json(delivery);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/api/deliveries/:deliveryId/ack',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = acknowledgeDeliverySchema.parse(req.body);
        const delivery = await bookingService.acknowledgeDelivery(
          String(req.params.deliveryId),
          parsed?.contactVersion
        );
        res.status(200).json(delivery);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/api/deliveries/:deliveryId/retry',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const delivery = await bookingService.retryDelivery(String(req.params.deliveryId));
        res.status(200).json(delivery);
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
