import crypto from 'node:crypto';
import type {
  BookingRecord,
  CreateBookingRequest,
  DeliveryRecord,
} from '@booking-challenge/shared';
import {
  CodeExhaustionError,
  ConflictError,
  generateConfirmationCode,
  normalizeConfirmationCode,
} from '../domain/index.js';
import { AsyncMutex } from './async-mutex.js';
import type {
  BookingStore,
  CreateBookingResult,
  PersistedSnapshot,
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

      const existingBooking = this.bookingsByReservationId.get(input.reservationId);
      if (existingBooking) {
        if (existingBooking.guest !== input.guest) {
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
        guest,
        confirmationCode: _ignoredCode,
        createdAt: _ignoredCreatedAt,
        ...extraFields
      } = input;

      const booking: BookingRecord = {
        ...extraFields,
        confirmationCode,
        reservationId,
        guest,
        createdAt: now,
      };

      const delivery: DeliveryRecord = {
        deliveryId: `del_${crypto.randomUUID()}`,
        reservationId: input.reservationId,
        confirmationCode,
        guest: input.guest,
        status: 'PENDING',
        attempts: [],
        nextRetryAt: null,
        deliveredAt: null,
        stalled: false,
        createdAt: now,
        updatedAt: now,
      };

      this.bookingsByCode.set(confirmationCode, booking);
      this.bookingsByReservationId.set(input.reservationId, booking);
      this.deliveriesById.set(delivery.deliveryId, delivery);
      this.deliveryIdByReservationId.set(input.reservationId, delivery.deliveryId);

      await this.persistLocked();

      return {
        booking: clone(booking),
        delivery: clone(delivery),
        created: true,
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
      const normalizedBooking: BookingRecord = {
        ...booking,
        confirmationCode: normalized,
      };
      this.bookingsByCode.set(normalized, normalizedBooking);
      this.bookingsByReservationId.set(normalizedBooking.reservationId, normalizedBooking);
    }

    for (const delivery of snapshot.deliveries) {
      this.deliveriesById.set(delivery.deliveryId, delivery);
      this.deliveryIdByReservationId.set(delivery.reservationId, delivery.deliveryId);
    }
  }

  protected buildSnapshot(): PersistedSnapshot {
    return {
      version: 1,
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
