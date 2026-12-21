import type {
  BookingRecord,
  CreateBookingRequest,
  DeliveryChannelType,
  DeliveryRecord,
} from '@booking-challenge/shared';

export interface CreateBookingResult {
  booking: BookingRecord;
  delivery: DeliveryRecord;
  created: boolean;
}

export interface UpdateContactInput {
  guest: string;
  channel: DeliveryChannelType;
}

export interface UpdateContactResult {
  booking: BookingRecord;
  delivery: DeliveryRecord;
  redirected: boolean;
  previousGuest: string;
  previousChannel: DeliveryChannelType;
  previousContactVersion: number;
}

export interface PersistedSnapshot {
  version: number;
  bookings: BookingRecord[];
  deliveries: DeliveryRecord[];
}

export interface BookingStore {
  init(): Promise<void>;
  createBookingWithDelivery(input: CreateBookingRequest): Promise<CreateBookingResult>;
  updateBookingContact(
    reservationId: string,
    input: UpdateContactInput
  ): Promise<UpdateContactResult>;
  findBookingByCode(code: string): Promise<BookingRecord | null>;
  findBookingByReservationId(reservationId: string): Promise<BookingRecord | null>;
  listBookings(): Promise<BookingRecord[]>;
  getDeliveryById(deliveryId: string): Promise<DeliveryRecord | null>;
  listDeliveries(): Promise<DeliveryRecord[]>;
  updateDelivery(
    deliveryId: string,
    updater: (current: DeliveryRecord) => DeliveryRecord
  ): Promise<DeliveryRecord | null>;
  recoverInFlightDeliveries(): Promise<DeliveryRecord[]>;
  flush(): Promise<void>;
}
