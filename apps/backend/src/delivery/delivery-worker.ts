import type { DeliveryAttempt, DeliveryRecord } from '@booking-challenge/shared';
import type { EventBus } from '../services/event-bus.js';
import type { BookingStore } from '../storage/index.js';
import { computeBackoffDelayMs, type BackoffConfig } from './backoff.js';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';

export interface DeliveryWorkerConfig extends BackoffConfig {
  stalledAfterAttempts: number;
  deliveryTimeoutMs: number;
}

export class DeliveryWorker {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();
  private readonly wakeRequested = new Set<string>();
  private stopped = false;
  private unsubscribeGuestOnline?: () => void;

  constructor(
    private readonly store: BookingStore,
    private readonly channel: DeliveryChannel,
    private readonly eventBus: EventBus,
    private readonly config: DeliveryWorkerConfig
  ) {}

  async start(): Promise<void> {
    this.stopped = false;

    if (this.channel.onGuestOnline) {
      this.unsubscribeGuestOnline = this.channel.onGuestOnline((guest) => {
        void this.wakePendingForGuest(guest);
      });
    }

    // Recover any deliveries that were pending or interrupted mid-flight before a restart
    const pendingDeliveries = await this.store.recoverInFlightDeliveries();
    for (const delivery of pendingDeliveries) {
      this.schedule(delivery.deliveryId, 0);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.unsubscribeGuestOnline?.();
    this.unsubscribeGuestOnline = undefined;

    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.wakeRequested.clear();

    await this.store.flush();
  }

  enqueue(deliveryId: string): void {
    if (this.stopped) return;
    this.schedule(deliveryId, 0);
  }

  async triggerImmediateRetry(deliveryId: string): Promise<DeliveryRecord | null> {
    const existing = await this.store.getDeliveryById(deliveryId);
    if (!existing) {
      return null;
    }

    if (existing.status === 'DELIVERED') {
      return existing;
    }

    this.clearTimer(deliveryId);
    if (!this.inFlight.has(deliveryId)) {
      this.schedule(deliveryId, 0);
    }
    return existing;
  }

  /**
   * Explicit ACK handler (e.g. from MANUAL_ACK mode or external callback endpoint).
   * Idempotent: acknowledging an already-DELIVERED record is a safe no-op.
   */
  async acknowledgeDelivery(deliveryId: string): Promise<DeliveryRecord | null> {
    this.clearTimer(deliveryId);
    const now = new Date().toISOString();

    let transitioned = false;
    const updated = await this.store.updateDelivery(deliveryId, (current) => {
      if (current.status === 'DELIVERED') {
        return current;
      }

      transitioned = true;
      const attempt: DeliveryAttempt = {
        attemptNumber: current.attempts.length + 1,
        startedAt: now,
        finishedAt: now,
        outcome: 'ACKED',
        latencyMs: 0,
      };

      return {
        ...current,
        status: 'DELIVERED',
        deliveredAt: now,
        nextRetryAt: null,
        stalled: false,
        attempts: [...current.attempts, attempt],
      };
    });

    if (!updated) {
      return null;
    }

    this.channel.markManuallyAcked?.(deliveryId);

    if (transitioned) {
      this.eventBus.emit('delivery.delivered', {
        deliveryId: updated.deliveryId,
        reservationId: updated.reservationId,
        guest: updated.guest,
        delivery: updated,
        summary: `Delivery ${updated.deliveryId} acknowledged for reservation ${updated.reservationId}`,
      });
    }

    return updated;
  }

  private async wakePendingForGuest(guest: string): Promise<void> {
    if (this.stopped) return;

    const all = await this.store.listDeliveries();
    for (const delivery of all) {
      if (delivery.guest !== guest || delivery.status === 'DELIVERED') {
        continue;
      }

      if (this.inFlight.has(delivery.deliveryId)) {
        this.wakeRequested.add(delivery.deliveryId);
        continue;
      }

      this.clearTimer(delivery.deliveryId);
      this.schedule(delivery.deliveryId, 0);
    }
  }

  private schedule(deliveryId: string, delayMs: number): void {
    if (this.stopped) return;
    this.clearTimer(deliveryId);

    const timer = setTimeout(() => {
      this.timers.delete(deliveryId);
      void this.executeAttempt(deliveryId);
    }, Math.max(0, delayMs));

    timer.unref?.();
    this.timers.set(deliveryId, timer);
  }

  private clearTimer(deliveryId: string): void {
    const existing = this.timers.get(deliveryId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(deliveryId);
    }
  }

  private async executeAttempt(deliveryId: string): Promise<void> {
    if (this.stopped || this.inFlight.has(deliveryId)) {
      return;
    }

    this.inFlight.add(deliveryId);

    try {
      const claimed = await this.store.updateDelivery(deliveryId, (current) => {
        if (current.status === 'DELIVERED') {
          return current;
        }
        return {
          ...current,
          status: 'IN_FLIGHT',
          nextRetryAt: null,
        };
      });

      if (!claimed || claimed.status === 'DELIVERED') {
        return;
      }

      const attemptNumber = claimed.attempts.length + 1;
      const startedAtMs = Date.now();
      const startedAt = new Date(startedAtMs).toISOString();

      this.eventBus.emit('delivery.attempt.started', {
        deliveryId: claimed.deliveryId,
        reservationId: claimed.reservationId,
        guest: claimed.guest,
        delivery: claimed,
        summary: `Attempt #${attemptNumber} started for ${claimed.reservationId} (${claimed.guest})`,
      });

      const result = await this.deliverWithTimeout(claimed);
      const finishedAtMs = Date.now();
      const finishedAt = new Date(finishedAtMs).toISOString();
      const latencyMs = Math.max(0, finishedAtMs - startedAtMs);

      const attempt: DeliveryAttempt = {
        attemptNumber,
        startedAt,
        finishedAt,
        outcome: result.outcome,
        ...(result.error ? { error: result.error } : {}),
        latencyMs,
      };

      if (result.acked) {
        let transitioned = false;
        const delivered = await this.store.updateDelivery(deliveryId, (current) => {
          if (current.status === 'DELIVERED') {
            return current;
          }
          transitioned = true;
          return {
            ...current,
            status: 'DELIVERED',
            deliveredAt: finishedAt,
            nextRetryAt: null,
            stalled: false,
            attempts: [...current.attempts, attempt],
          };
        });

        if (delivered && transitioned) {
          this.eventBus.emit('delivery.delivered', {
            deliveryId: delivered.deliveryId,
            reservationId: delivered.reservationId,
            guest: delivered.guest,
            delivery: delivered,
            attempt,
            summary: `Delivered confirmation for ${delivered.reservationId} to ${delivered.guest} on attempt #${attemptNumber}`,
          });
        }
        return;
      }

      const delayMs = computeBackoffDelayMs(attemptNumber, this.config);
      const nextRetryAt = new Date(Date.now() + delayMs).toISOString();

      const updated = await this.store.updateDelivery(deliveryId, (current) => {
        // Guard against an explicit ACK arriving while this attempt was in-flight
        if (current.status === 'DELIVERED') {
          return current;
        }
        const attempts = [...current.attempts, attempt];
        const stalled = attempts.length >= this.config.stalledAfterAttempts;
        return {
          ...current,
          status: 'PENDING',
          attempts,
          nextRetryAt,
          stalled,
        };
      });

      if (!updated || updated.status === 'DELIVERED') {
        return;
      }

      this.eventBus.emit('delivery.attempt.failed', {
        deliveryId: updated.deliveryId,
        reservationId: updated.reservationId,
        guest: updated.guest,
        delivery: updated,
        attempt,
        summary: `Attempt #${attemptNumber} for ${updated.reservationId} did not ACK (${result.error ?? result.outcome}); retrying in ${delayMs}ms`,
      });

      if (updated.stalled && updated.attempts.length === this.config.stalledAfterAttempts) {
        this.eventBus.emit('delivery.stalled', {
          deliveryId: updated.deliveryId,
          reservationId: updated.reservationId,
          guest: updated.guest,
          delivery: updated,
          summary: `Delivery for ${updated.reservationId} reached ${updated.attempts.length} attempts (flagged stalled; continuing capped retries)`,
        });
      }

      if (!this.stopped) {
        const shouldWakeImmediately = this.wakeRequested.delete(deliveryId);
        this.schedule(deliveryId, shouldWakeImmediately ? 0 : delayMs);
      }
    } finally {
      this.inFlight.delete(deliveryId);
    }
  }

  private async deliverWithTimeout(delivery: DeliveryRecord): Promise<DeliveryChannelResult> {
    let timeoutHandle: NodeJS.Timeout | undefined;

    const timeoutPromise = new Promise<DeliveryChannelResult>((resolve) => {
      timeoutHandle = setTimeout(() => {
        resolve({
          acked: false,
          outcome: 'TIMEOUT',
          error: `Delivery timed out after ${this.config.deliveryTimeoutMs}ms`,
        });
      }, this.config.deliveryTimeoutMs);
      timeoutHandle.unref?.();
    });

    try {
      const channelPromise = this.channel
        .deliver({
          deliveryId: delivery.deliveryId,
          confirmationCode: delivery.confirmationCode,
          reservationId: delivery.reservationId,
          guest: delivery.guest,
        })
        .catch((error: unknown): DeliveryChannelResult => ({
          acked: false,
          outcome: 'FAILED',
          error: error instanceof Error ? error.message : 'Unknown delivery transport error',
        }));

      return await Promise.race([channelPromise, timeoutPromise]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}
