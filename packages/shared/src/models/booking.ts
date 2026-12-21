import type { DeliveryChannelType } from '../constants.js';

export interface ContactHistoryEntry {
  channel: DeliveryChannelType;
  guest: string;
  contactVersion: number;
  changedAt: string;
}

export interface BookingRecord {
  confirmationCode: string;
  reservationId: string;
  guest: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  initialGuest: string;
  initialChannel: DeliveryChannelType;
  contactHistory: ContactHistoryEntry[];
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface CreateBookingRequest {
  reservationId: string;
  guest: string;
  channel?: DeliveryChannelType;
  [key: string]: unknown;
}

/**
 * Response returned by POST /bookings.
 * Intentionally omits confirmationCode because delivery is strictly out-of-band.
 */
export interface CreateBookingResponse {
  reservationId: string;
  guest: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  deliveryId: string;
  status: 'PENDING' | 'IN_FLIGHT' | 'DELIVERED';
  idempotentReplay: boolean;
  message: string;
}

export interface ChangeContactRequest {
  guest: string;
  channel?: DeliveryChannelType;
}

/**
 * Response returned by PATCH /bookings/:reservationId/contact.
 * Intentionally omits confirmationCode because delivery remains out-of-band.
 */
export interface ChangeContactResponse {
  reservationId: string;
  guest: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  deliveryId: string;
  status: 'PENDING' | 'IN_FLIGHT' | 'DELIVERED';
  redirected: boolean;
  message: string;
}
