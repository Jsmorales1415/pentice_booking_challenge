import { z } from 'zod';
import { deliveryChannelSchema } from './booking.schema.js';

export const guestDeviceModeSchema = z.enum(['ONLINE', 'OFFLINE', 'DROP_NEXT_ACK', 'MANUAL_ACK']);

export const updateGuestDeviceSchema = z.object({
  mode: guestDeviceModeSchema,
  channel: deliveryChannelSchema.optional(),
  simulatedLatencyMs: z.number().int().min(0).max(10000).optional(),
});
