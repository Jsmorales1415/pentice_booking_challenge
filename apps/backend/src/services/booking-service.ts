import type {
  BookingRecord,
  CreateBookingRequest,
  CreateBookingResponse,
  DeliveryRecord,
} from '@booking-challenge/shared';
import type { DeliveryWorker } from '../delivery/index.js';
import { NotFoundError } from '../domain/index.js';
import type { BookingStore } from '../storage/index.js';
import type { EventBus } from './event-bus.js';

export interface CreateBookingOutcome {
  httpStatus: 200 | 202;
  body: CreateBookingResponse;
}

export class BookingService {
  constructor(
    private readonly store: BookingStore,
    private readonly deliveryWorker: DeliveryWorker,
    private readonly eventBus: EventBus
  ) {}

  async createBooking(input: CreateBookingRequest): Promise<CreateBookingOutcome> {
    const { booking, delivery, created } = await this.store.createBookingWithDelivery(input);

    if (created) {
      this.eventBus.emit('booking.created', {
        deliveryId: delivery.deliveryId,
        reservationId: booking.reservationId,
        guest: booking.guest,
        delivery,
        summary: `Booking ${booking.reservationId} accepted for ${booking.guest}; out-of-band delivery queued`,
      });

      this.deliveryWorker.enqueue(delivery.deliveryId);

      return {
        httpStatus: 202,
        body: {
          reservationId: booking.reservationId,
          guest: booking.guest,
          deliveryId: delivery.deliveryId,
          status: delivery.status,
          idempotentReplay: false,
          message: 'Booking accepted; confirmation will be delivered out-of-band.',
        },
      };
    }

    return {
      httpStatus: 200,
      body: {
        reservationId: booking.reservationId,
        guest: booking.guest,
        deliveryId: delivery.deliveryId,
        status: delivery.status,
        idempotentReplay: true,
        message: 'Booking already registered; duplicate confirmation suppressed.',
      },
    };
  }

  async getBookingByCode(code: string): Promise<BookingRecord> {
    const booking = await this.store.findBookingByCode(code);
    if (!booking) {
      throw new NotFoundError(`No booking found for confirmation code "${code}"`);
    }
    return booking;
  }

  async listDeliveries(): Promise<DeliveryRecord[]> {
    return this.store.listDeliveries();
  }

  async getDeliveryById(deliveryId: string): Promise<DeliveryRecord> {
    const delivery = await this.store.getDeliveryById(deliveryId);
    if (!delivery) {
      throw new NotFoundError(`Delivery "${deliveryId}" not found`);
    }
    return delivery;
  }

  async acknowledgeDelivery(deliveryId: string): Promise<DeliveryRecord> {
    const delivery = await this.deliveryWorker.acknowledgeDelivery(deliveryId);
    if (!delivery) {
      throw new NotFoundError(`Delivery "${deliveryId}" not found`);
    }
    return delivery;
  }

  async retryDelivery(deliveryId: string): Promise<DeliveryRecord> {
    const delivery = await this.deliveryWorker.triggerImmediateRetry(deliveryId);
    if (!delivery) {
      throw new NotFoundError(`Delivery "${deliveryId}" not found`);
    }
    return delivery;
  }
}
