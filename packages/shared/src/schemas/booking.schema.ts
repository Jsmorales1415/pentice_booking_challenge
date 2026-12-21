import { z } from 'zod';
import {
  CONFIRMATION_CODE_REGEX,
  EMAIL_REGEX,
  SMS_PHONE_REGEX,
  inferChannelFromContact,
  normalizeContactTarget,
  type DeliveryChannelType,
} from '../constants.js';

export const deliveryChannelSchema = z.enum(['email', 'sms']);

function validateContactFormat(
  guest: string,
  channel: DeliveryChannelType,
  ctx: z.RefinementCtx
): void {
  if (channel === 'email' && !EMAIL_REGEX.test(guest)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['guest'],
      message: 'guest must be a valid email address when channel is "email"',
    });
  } else if (channel === 'sms' && !SMS_PHONE_REGEX.test(guest)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['guest'],
      message: 'guest must be a valid phone number (7-20 digits, optional +) when channel is "sms"',
    });
  }
}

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
    channel: deliveryChannelSchema.optional(),
  })
  .passthrough()
  .superRefine((data, ctx) => {
    const resolvedChannel = data.channel ?? inferChannelFromContact(data.guest);
    validateContactFormat(data.guest, resolvedChannel, ctx);
  })
  .transform((data) => {
    const channel = data.channel ?? inferChannelFromContact(data.guest);
    return {
      ...data,
      channel,
      guest: normalizeContactTarget(data.guest, channel),
    };
  });

export const changeContactSchema = z
  .object({
    guest: z
      .string()
      .trim()
      .min(1, 'guest contact is required')
      .max(256, 'guest contact must be at most 256 characters'),
    channel: deliveryChannelSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const resolvedChannel = data.channel ?? inferChannelFromContact(data.guest);
    validateContactFormat(data.guest, resolvedChannel, ctx);
  })
  .transform((data) => {
    const channel = data.channel ?? inferChannelFromContact(data.guest);
    return {
      guest: normalizeContactTarget(data.guest, channel),
      channel,
    };
  });

export const acknowledgeDeliverySchema = z
  .object({
    contactVersion: z.number().int().positive().optional(),
  })
  .optional();

export const confirmationCodeParamSchema = z
  .string()
  .trim()
  .regex(CONFIRMATION_CODE_REGEX, 'Confirmation code must be exactly 5 alphanumeric characters')
  .transform((value) => value.toLowerCase());
