import { z } from 'zod';

export const guestDeviceModeSchema = z.enum(['ONLINE', 'OFFLINE', 'DROP_NEXT_ACK', 'MANUAL_ACK']);

export const updateGuestDeviceSchema = z.object({
  mode: guestDeviceModeSchema,
  simulatedLatencyMs: z.number().int().min(0).max(10000).optional(),
});
