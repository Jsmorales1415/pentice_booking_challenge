import { z } from 'zod';
import { CONFIRMATION_CODE_REGEX } from '../constants.js';

export const createBookingSchema = z
  .object({
    reservationId: z
      .string()
      .trim()
      .min(1, 'reservationId is required')
      .max(128, 'reservationId must be at most 128 characters'),
    guest: z
      .string()
      .trim()
      .min(1, 'guest contact is required')
      .max(256, 'guest contact must be at most 256 characters'),
  })
  .passthrough();

export const confirmationCodeParamSchema = z
  .string()
  .trim()
  .regex(CONFIRMATION_CODE_REGEX, 'Confirmation code must be exactly 5 alphanumeric characters')
  .transform((value) => value.toLowerCase());
