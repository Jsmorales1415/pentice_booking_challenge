import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  deliveryChannelSchema,
  updateGuestDeviceSchema,
} from '@booking-challenge/shared';
import type { GuestDeviceSimulator } from '../../delivery/index.js';
import { NotFoundError, ValidationError } from '../../domain/index.js';

export function createSimulatorRouter(simulator: GuestDeviceSimulator): Router {
  const router = Router();

  router.get('/api/simulator/guests', (_req: Request, res: Response) => {
    res.status(200).json({ guests: simulator.listDevices() });
  });

  router.get('/api/simulator/guests/:guest', (req: Request, res: Response, next: NextFunction) => {
    try {
      const guest = String(req.params.guest).trim();
      const rawChannel = req.query.channel;
      const channel =
        typeof rawChannel === 'string' ? deliveryChannelSchema.parse(rawChannel) : undefined;
      const device = simulator.getDevice(guest, channel);
      if (!device) {
        throw new NotFoundError(`Simulated device not found for guest "${guest}"`);
      }
      res.status(200).json(device);
    } catch (error) {
      next(error);
    }
  });

  router.put('/api/simulator/guests/:guest', (req: Request, res: Response, next: NextFunction) => {
    try {
      const guest = String(req.params.guest).trim();
      if (!guest) {
        throw new ValidationError('guest path parameter is required');
      }
      const parsed = updateGuestDeviceSchema.parse(req.body);
      const updated = simulator.setDeviceState(
        guest,
        parsed.mode,
        parsed.simulatedLatencyMs,
        parsed.channel
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
