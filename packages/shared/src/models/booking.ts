export interface BookingRecord {
  confirmationCode: string;
  reservationId: string;
  guest: string;
  createdAt: string;
  [key: string]: unknown;
}

export interface CreateBookingRequest {
  reservationId: string;
  guest: string;
  [key: string]: unknown;
}

/**
 * Response returned by POST /bookings.
 * Intentionally omits confirmationCode because delivery is strictly out-of-band.
 */
export interface CreateBookingResponse {
  reservationId: string;
  guest: string;
  deliveryId: string;
  status: 'PENDING' | 'IN_FLIGHT' | 'DELIVERED';
  idempotentReplay: boolean;
  message: string;
}
