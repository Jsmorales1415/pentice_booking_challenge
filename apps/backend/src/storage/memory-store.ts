import crypto from 'node:crypto';
import {
  inferChannelFromContact,
  normalizeContactTarget,
  type BookingRecord,
  type CreateBookingRequest,
  type DeliveryRecord,
} from '@booking-challenge/shared';
import {
  CodeExhaustionError,
  ConflictError,
  NotFoundError,
  generateConfirmationCode,
  normalizeConfirmationCode,
} from '../domain/index.js';
import { AsyncMutex } from './async-mutex.js';
import type {
  BookingStore,
  CreateBookingResult,
  PersistedSnapshot,
  UpdateContactInput,
  UpdateContactResult,
} from './store.interface.js';

const MAX_CODE_GENERATION_ATTEMPTS = 25;

export interface MemoryStoreOptions {
  latencyMs?: number;
  codeGenerator?: () => string;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MemoryBookingStore implements BookingStore {
  protected readonly mutex = new AsyncMutex();
  protected readonly bookingsByCode = new Map<string, BookingRecord>();
  protected readonly bookingsByReservationId = new Map<string, BookingRecord>();
  protected readonly deliveriesById = new Map<string, DeliveryRecord>();
  protected readonly deliveryIdByReservationId = new Map<string, string>();
  protected readonly latencyMs: number;
  private readonly codeGenerator: () => string;

  constructor(options: MemoryStoreOptions = {}) {
    this.latencyMs = options.latencyMs ?? 0;
    this.codeGenerator = options.codeGenerator ?? generateConfirmationCode;
  }

  async init(): Promise<void> {
    await this.simulateLatency();
  }

  async createBookingWithDelivery(input: CreateBookingRequest): Promise<CreateBookingResult> {
    return this.mutex.runExclusive(async () => {
      await this.simulateLatency();

      const resolvedChannel = input.channel ?? inferChannelFromContact(input.guest);
      const normalizedGuest = normalizeContactTarget(input.guest, resolvedChannel);

      const existingBooking = this.bookingsByReservationId.get(input.reservationId);
      if (existingBooking) {
        const matchesCurrent =
          existingBooking.guest === normalizedGuest &&
          existingBooking.channel === resolvedChannel;
        const matchesInitial =
          existingBooking.initialGuest === normalizedGuest &&
          existingBooking.initialChannel === resolvedChannel;

        if (!matchesCurrent && !matchesInitial) {
          throw new ConflictError(
            `Reservation "${input.reservationId}" is already registered to a different guest`
          );
        }

        const existingDeliveryId = this.deliveryIdByReservationId.get(input.reservationId);
        const existingDelivery = existingDeliveryId
          ? this.deliveriesById.get(existingDeliveryId)
          : undefined;

        if (!existingDelivery) {
          throw new ConflictError(
            `Delivery state missing for existing reservation "${input.reservationId}"`
          );
        }

        return {
          booking: clone(existingBooking),
          delivery: clone(existingDelivery),
          created: false,
        };
      }

      const confirmationCode = this.allocateUniqueCode();
      const now = new Date().toISOString();
      const {
        reservationId,
        guest: _rawGuest,
        channel: _rawChannel,
        confirmationCode: _ignoredCode,
        createdAt: _ignoredCreatedAt,
        updatedAt: _ignoredUpdatedAt,
        contactVersion: _ignoredVersion,
        initialGuest: _ignoredInitialGuest,
        initialChannel: _ignoredInitialChannel,
        contactHistory: _ignoredHistory,
        ...extraFields
      } = input;

      const booking: BookingRecord = {
        ...extraFields,
        confirmationCode,
        reservationId,
        guest: normalizedGuest,
        channel: resolvedChannel,
        contactVersion: 1,
        initialGuest: normalizedGuest,
        initialChannel: resolvedChannel,
        contactHistory: [],
        createdAt: now,
        updatedAt: now,
      };

      const delivery: DeliveryRecord = {
        deliveryId: `del_${crypto.randomUUID()}`,
        reservationId,
        confirmationCode,
        guest: normalizedGuest,
        channel: resolvedChannel,
        contactVersion: 1,
        contactHistory: [],
        status: 'PENDING',
        attempts: [],
        nextRetryAt: null,
        deliveredAt: null,
        stalled: false,
        createdAt: now,
        updatedAt: now,
      };

      this.bookingsByCode.set(confirmationCode, booking);
      this.bookingsByReservationId.set(reservationId, booking);
      this.deliveriesById.set(delivery.deliveryId, delivery);
      this.deliveryIdByReservationId.set(reservationId, delivery.deliveryId);

      await this.persistLocked();

      return {
        booking: clone(booking),
        delivery: clone(delivery),
        created: true,
      };
    });
  }

  async updateBookingContact(
    reservationId: string,
    input: UpdateContactInput
  ): Promise<UpdateContactResult> {
    return this.mutex.runExclusive(async () => {
      await this.simulateLatency();

      const booking = this.bookingsByReservationId.get(reservationId);
      if (!booking) {
        throw new NotFoundError(`No booking found for reservation "${reservationId}"`);
      }

      const deliveryId = this.deliveryIdByReservationId.get(reservationId);
      const delivery = deliveryId ? this.deliveriesById.get(deliveryId) : undefined;
      if (!delivery) {
        throw new NotFoundError(`Delivery state missing for reservation "${reservationId}"`);
      }

      if (delivery.status === 'DELIVERED') {
        throw new ConflictError(
          `Confirmation for reservation "${reservationId}" has already been acknowledged; contact cannot be redirected`
        );
      }

      const normalizedGuest = normalizeContactTarget(input.guest, input.channel);
      const previousGuest = booking.guest;
      const previousChannel = booking.channel;
      const previousContactVersion = booking.contactVersion;

      if (previousGuest === normalizedGuest && previousChannel === input.channel) {
        return {
          booking: clone(booking),
          delivery: clone(delivery),
          redirected: false,
          previousGuest,
          previousChannel,
          previousContactVersion,
        };
      }

      const now = new Date().toISOString();
      const nextVersion = previousContactVersion + 1;
      const historyEntry = {
        channel: previousChannel,
        guest: previousGuest,
        contactVersion: previousContactVersion,
        changedAt: now,
      };

      booking.guest = normalizedGuest;
      booking.channel = input.channel;
      booking.contactVersion = nextVersion;
      booking.contactHistory = [...booking.contactHistory, historyEntry];
      booking.updatedAt = now;

      delivery.guest = normalizedGuest;
      delivery.channel = input.channel;
      delivery.contactVersion = nextVersion;
      delivery.contactHistory = [...delivery.contactHistory, historyEntry];
      delivery.status = 'PENDING';
      delivery.nextRetryAt = null;
      delivery.stalled = false;
      delivery.updatedAt = now;

      await this.persistLocked();

      return {
        booking: clone(booking),
        delivery: clone(delivery),
        redirected: true,
        previousGuest,
        previousChannel,
        previousContactVersion,
      };
    });
  }

  async findBookingByCode(code: string): Promise<BookingRecord | null> {
    await this.simulateLatency();
    const normalized = normalizeConfirmationCode(code);
    const found = this.bookingsByCode.get(normalized);
    return found ? clone(found) : null;
  }

  async findBookingByReservationId(reservationId: string): Promise<BookingRecord | null> {
    await this.simulateLatency();
    const found = this.bookingsByReservationId.get(reservationId);
    return found ? clone(found) : null;
  }

  async listBookings(): Promise<BookingRecord[]> {
    await this.simulateLatency();
    return Array.from(this.bookingsByCode.values())
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getDeliveryById(deliveryId: string): Promise<DeliveryRecord | null> {
    await this.simulateLatency();
    const found = this.deliveriesById.get(deliveryId);
    return found ? clone(found) : null;
  }

  async listDeliveries(): Promise<DeliveryRecord[]> {
    await this.simulateLatency();
    return Array.from(this.deliveriesById.values())
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async updateDelivery(
    deliveryId: string,
    updater: (current: DeliveryRecord) => DeliveryRecord
  ): Promise<DeliveryRecord | null> {
    return this.mutex.runExclusive(async () => {
      await this.simulateLatency();

      const current = this.deliveriesById.get(deliveryId);
      if (!current) {
        return null;
      }

      const updated = updater(clone(current));
      updated.updatedAt = new Date().toISOString();
      this.deliveriesById.set(deliveryId, updated);

      await this.persistLocked();
      return clone(updated);
    });
  }

  async recoverInFlightDeliveries(): Promise<DeliveryRecord[]> {
    return this.mutex.runExclusive(async () => {
      await this.simulateLatency();
      const pending: DeliveryRecord[] = [];
      let changed = false;
      const now = new Date().toISOString();

      for (const delivery of this.deliveriesById.values()) {
        if (delivery.status === 'IN_FLIGHT') {
          delivery.status = 'PENDING';
          delivery.nextRetryAt = null;
          delivery.updatedAt = now;
          changed = true;
        }
        if (delivery.status === 'PENDING') {
          pending.push(clone(delivery));
        }
      }

      if (changed) {
        await this.persistLocked();
      }

      return pending;
    });
  }

  async flush(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      await this.persistLocked();
    });
  }

  protected loadSnapshot(snapshot: PersistedSnapshot): void {
    this.bookingsByCode.clear();
    this.bookingsByReservationId.clear();
    this.deliveriesById.clear();
    this.deliveryIdByReservationId.clear();

    for (const booking of snapshot.bookings) {
      const normalized = normalizeConfirmationCode(booking.confirmationCode);
      const channel = booking.channel ?? inferChannelFromContact(booking.guest);
      const normalizedGuest = normalizeContactTarget(booking.guest, channel);
      const normalizedBooking: BookingRecord = {
        ...booking,
        confirmationCode: normalized,
        guest: normalizedGuest,
        channel,
        contactVersion: booking.contactVersion ?? 1,
        initialGuest: booking.initialGuest ?? normalizedGuest,
        initialChannel: booking.initialChannel ?? channel,
        contactHistory: booking.contactHistory ?? [],
        updatedAt: booking.updatedAt ?? booking.createdAt,
      };
      this.bookingsByCode.set(normalized, normalizedBooking);
      this.bookingsByReservationId.set(normalizedBooking.reservationId, normalizedBooking);
    }

    for (const delivery of snapshot.deliveries) {
      const channel = delivery.channel ?? inferChannelFromContact(delivery.guest);
      const normalizedDelivery: DeliveryRecord = {
        ...delivery,
        guest: normalizeContactTarget(delivery.guest, channel),
        channel,
        contactVersion: delivery.contactVersion ?? 1,
        contactHistory: delivery.contactHistory ?? [],
      };
      this.deliveriesById.set(normalizedDelivery.deliveryId, normalizedDelivery);
      this.deliveryIdByReservationId.set(
        normalizedDelivery.reservationId,
        normalizedDelivery.deliveryId
      );
    }
  }

  protected buildSnapshot(): PersistedSnapshot {
    return {
      version: 2,
      bookings: Array.from(this.bookingsByCode.values()),
      deliveries: Array.from(this.deliveriesById.values()),
    };
  }

  protected async persistLocked(): Promise<void> {
    // No-op for pure in-memory store; overridden by FileBookingStore.
  }

  protected async simulateLatency(): Promise<void> {
    if (this.latencyMs > 0) {
      await sleep(this.latencyMs);
    }
  }

  private allocateUniqueCode(): string {
    for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt += 1) {
      const candidate = normalizeConfirmationCode(this.codeGenerator());
      if (!this.bookingsByCode.has(candidate)) {
        return candidate;
      }
    }
    throw new CodeExhaustionError();
  }
}
