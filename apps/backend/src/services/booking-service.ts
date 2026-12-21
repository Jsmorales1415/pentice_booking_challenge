import type {
  BookingRecord,
  ChangeContactResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  DeliveryChannelType,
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
        channel: booking.channel,
        delivery,
        summary: `Booking ${booking.reservationId} accepted for ${booking.channel.toUpperCase()} (${booking.guest}); out-of-band delivery queued`,
      });

      this.deliveryWorker.enqueue(delivery.deliveryId);

      return {
        httpStatus: 202,
        body: {
          reservationId: booking.reservationId,
          guest: booking.guest,
          channel: booking.channel,
          contactVersion: booking.contactVersion,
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
        channel: booking.channel,
        contactVersion: booking.contactVersion,
        deliveryId: delivery.deliveryId,
        status: delivery.status,
        idempotentReplay: true,
        message: 'Booking already registered; duplicate confirmation suppressed.',
      },
    };
  }

  async changeBookingContact(
    reservationId: string,
    input: { guest: string; channel: DeliveryChannelType }
  ): Promise<ChangeContactResponse> {
    const result = await this.store.updateBookingContact(reservationId, input);

    if (result.redirected) {
      this.eventBus.emit('booking.contact.changed', {
        deliveryId: result.delivery.deliveryId,
        reservationId: result.booking.reservationId,
        guest: result.booking.guest,
        channel: result.booking.channel,
        delivery: result.delivery,
        summary: `Redirected ${result.booking.reservationId} from ${result.previousChannel.toUpperCase()} (${result.previousGuest}) to ${result.booking.channel.toUpperCase()} (${result.booking.guest}) [v${result.booking.contactVersion}]`,
      });

      this.deliveryWorker.redirectDelivery(
        result.delivery.deliveryId,
        result.previousChannel,
        result.previousGuest,
        result.booking.contactVersion
      );
    }

    return {
      reservationId: result.booking.reservationId,
      guest: result.booking.guest,
      channel: result.booking.channel,
      contactVersion: result.booking.contactVersion,
      deliveryId: result.delivery.deliveryId,
      status: result.delivery.status,
      redirected: result.redirected,
      message: result.redirected
        ? 'Contact updated; delivery redirected to the new contact only.'
        : 'Contact unchanged; existing delivery remains active.',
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

  async acknowledgeDelivery(
    deliveryId: string,
    contactVersion?: number
  ): Promise<DeliveryRecord> {
    const delivery = await this.deliveryWorker.acknowledgeDelivery(deliveryId, contactVersion);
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
