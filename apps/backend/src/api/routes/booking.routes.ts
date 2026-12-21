import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  changeContactSchema,
  confirmationCodeParamSchema,
  createBookingSchema,
} from '@booking-challenge/shared';
import type { BookingService } from '../../services/index.js';

export function createBookingPostRouter(bookingService: BookingService): Router {
  const router = Router();

  router.post('/bookings', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = createBookingSchema.parse(req.body);
      const outcome = await bookingService.createBooking(parsed);
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    '/bookings/:reservationId/contact',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const reservationId = String(req.params.reservationId).trim();
        const parsed = changeContactSchema.parse(req.body);
        const result = await bookingService.changeBookingContact(reservationId, parsed);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}

/**
 * Mounted LAST in the Express router chain so utility/API routes (/health, /docs, /api/*)
 * are never shadowed by the root /:code lookup endpoint.
 */
export function createBookingCodeLookupRouter(bookingService: BookingService): Router {
  const router = Router();

  router.get('/:code', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const normalizedCode = confirmationCodeParamSchema.parse(req.params.code);
      const booking = await bookingService.getBookingByCode(normalizedCode);
      res.status(200).json(booking);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
