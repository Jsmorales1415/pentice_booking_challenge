import type {
  DeliveryAttempt,
  DeliveryChannelType,
  DeliveryRecord,
} from '@booking-challenge/shared';
import { ConflictError } from '../domain/index.js';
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
  private readonly inFlightControllers = new Map<string, AbortController>();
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
      this.unsubscribeGuestOnline = this.channel.onGuestOnline((guest, channel) => {
        void this.wakePendingForGuest(guest, channel);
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

    for (const controller of this.inFlightControllers.values()) {
      controller.abort();
    }
    this.inFlightControllers.clear();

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

  /**
   * Called immediately after a guest changes their contact pre-ACK.
   * Cancels pending retries to the old contact, retracts any un-ACKed inbox entry on
   * the old device, aborts any in-flight attempt to the old contact, and schedules
   * immediate delivery to the new contact while preserving single-flight execution.
   */
  redirectDelivery(
    deliveryId: string,
    previousChannel: DeliveryChannelType,
    previousGuest: string,
    newContactVersion: number
  ): void {
    if (this.stopped) return;

    this.clearTimer(deliveryId);
    this.channel.retractUnacked?.(
      deliveryId,
      previousChannel,
      previousGuest,
      `Contact updated to version ${newContactVersion}`
    );

    if (this.inFlight.has(deliveryId)) {
      this.wakeRequested.add(deliveryId);
      this.inFlightControllers.get(deliveryId)?.abort();
      return;
    }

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
    if (this.inFlight.has(deliveryId)) {
      this.wakeRequested.add(deliveryId);
    } else {
      this.schedule(deliveryId, 0);
    }
    return existing;
  }

  /**
   * Explicit ACK handler (e.g. from MANUAL_ACK mode or external callback endpoint).
   * Fences stale ACKs by contactVersion when provided and is idempotent once DELIVERED.
   */
  async acknowledgeDelivery(
    deliveryId: string,
    expectedContactVersion?: number
  ): Promise<DeliveryRecord | null> {
    const now = new Date().toISOString();

    let transitioned = false;
    const updated = await this.store.updateDelivery(deliveryId, (current) => {
      if (
        expectedContactVersion !== undefined &&
        current.contactVersion !== expectedContactVersion
      ) {
        throw new ConflictError(
          `Stale acknowledgement for contactVersion ${expectedContactVersion}; current contactVersion is ${current.contactVersion}`
        );
      }

      if (current.status === 'DELIVERED') {
        return current;
      }

      transitioned = true;
      const attempt: DeliveryAttempt = {
        attemptNumber: current.attempts.length + 1,
        channel: current.channel,
        guest: current.guest,
        contactVersion: current.contactVersion,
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

    this.clearTimer(deliveryId);
    this.channel.markManuallyAcked?.(deliveryId, updated.contactVersion);

    if (transitioned) {
      this.eventBus.emit('delivery.delivered', {
        deliveryId: updated.deliveryId,
        reservationId: updated.reservationId,
        guest: updated.guest,
        channel: updated.channel,
        delivery: updated,
        summary: `Delivery ${updated.deliveryId} acknowledged on ${updated.channel.toUpperCase()} (${updated.guest}) for reservation ${updated.reservationId}`,
      });
    }

    return updated;
  }

  private async wakePendingForGuest(guest: string, channel: DeliveryChannelType): Promise<void> {
    if (this.stopped) return;

    const all = await this.store.listDeliveries();
    for (const delivery of all) {
      if (
        delivery.guest !== guest ||
        delivery.channel !== channel ||
        delivery.status === 'DELIVERED'
      ) {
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
    const controller = new AbortController();
    this.inFlightControllers.set(deliveryId, controller);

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
        channel: claimed.channel,
        delivery: claimed,
        summary: `Attempt #${attemptNumber} (${claimed.channel.toUpperCase()} v${claimed.contactVersion}) started for ${claimed.reservationId} -> ${claimed.guest}`,
      });

      const result = await this.deliverWithTimeout(claimed, controller.signal);
      const finishedAtMs = Date.now();
      const finishedAt = new Date(finishedAtMs).toISOString();
      const latencyMs = Math.max(0, finishedAtMs - startedAtMs);

      const attempt: DeliveryAttempt = {
        attemptNumber,
        channel: claimed.channel,
        guest: claimed.guest,
        contactVersion: claimed.contactVersion,
        startedAt,
        finishedAt,
        outcome: result.outcome,
        ...(result.error ? { error: result.error } : {}),
        latencyMs,
      };

      let superseded = false;
      let transitionedToDelivered = false;
      const delayMs = computeBackoffDelayMs(attemptNumber, this.config);
      const nextRetryAt = new Date(Date.now() + delayMs).toISOString();

      const updated = await this.store.updateDelivery(deliveryId, (current) => {
        if (current.status === 'DELIVERED') {
          return current;
        }

        // Fencing check: if the contact changed while this attempt was in-flight,
        // discard/cancel this stale attempt and keep delivery PENDING for the new contact.
        if (
          current.contactVersion !== claimed.contactVersion ||
          result.outcome === 'CANCELLED' ||
          controller.signal.aborted
        ) {
          superseded = true;
          const cancelledAttempt: DeliveryAttempt = {
            ...attempt,
            outcome: 'CANCELLED',
            error: attempt.error ?? 'Superseded by guest contact change',
          };
          return {
            ...current,
            status: 'PENDING',
            nextRetryAt: null,
            attempts: [...current.attempts, cancelledAttempt],
          };
        }

        if (result.acked) {
          transitionedToDelivered = true;
          return {
            ...current,
            status: 'DELIVERED',
            deliveredAt: finishedAt,
            nextRetryAt: null,
            stalled: false,
            attempts: [...current.attempts, attempt],
          };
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

      if (!updated) {
        return;
      }

      if (superseded) {
        this.channel.retractUnacked?.(
          deliveryId,
          claimed.channel,
          claimed.guest,
          `Superseded by contactVersion ${updated.contactVersion}`
        );

        this.eventBus.emit('delivery.attempt.cancelled', {
          deliveryId: updated.deliveryId,
          reservationId: updated.reservationId,
          guest: updated.guest,
          channel: updated.channel,
          delivery: updated,
          attempt: updated.attempts[updated.attempts.length - 1],
          summary: `Attempt #${attemptNumber} to ${claimed.channel.toUpperCase()} "${claimed.guest}" cancelled; redirecting to ${updated.channel.toUpperCase()} "${updated.guest}" (v${updated.contactVersion})`,
        });

        this.wakeRequested.delete(deliveryId);
        if (!this.stopped) {
          this.schedule(deliveryId, 0);
        }
        return;
      }

      if (transitionedToDelivered) {
        this.eventBus.emit('delivery.delivered', {
          deliveryId: updated.deliveryId,
          reservationId: updated.reservationId,
          guest: updated.guest,
          channel: updated.channel,
          delivery: updated,
          attempt,
          summary: `Delivered confirmation for ${updated.reservationId} via ${updated.channel.toUpperCase()} to ${updated.guest} on attempt #${attemptNumber}`,
        });
        return;
      }

      if (updated.status === 'DELIVERED') {
        return;
      }

      this.eventBus.emit('delivery.attempt.failed', {
        deliveryId: updated.deliveryId,
        reservationId: updated.reservationId,
        guest: updated.guest,
        channel: updated.channel,
        delivery: updated,
        attempt,
        summary: `Attempt #${attemptNumber} (${updated.channel.toUpperCase()}) for ${updated.reservationId} did not ACK (${result.error ?? result.outcome}); retrying in ${delayMs}ms`,
      });

      if (updated.stalled && updated.attempts.length === this.config.stalledAfterAttempts) {
        this.eventBus.emit('delivery.stalled', {
          deliveryId: updated.deliveryId,
          reservationId: updated.reservationId,
          guest: updated.guest,
          channel: updated.channel,
          delivery: updated,
          summary: `Delivery for ${updated.reservationId} reached ${updated.attempts.length} attempts (flagged stalled; continuing capped retries)`,
        });
      }

      if (!this.stopped) {
        const shouldWakeImmediately = this.wakeRequested.delete(deliveryId);
        this.schedule(deliveryId, shouldWakeImmediately ? 0 : delayMs);
      }
    } finally {
      this.inFlightControllers.delete(deliveryId);
      this.inFlight.delete(deliveryId);
    }
  }

  private async deliverWithTimeout(
    delivery: DeliveryRecord,
    signal: AbortSignal
  ): Promise<DeliveryChannelResult> {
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
        .deliver(
          {
            deliveryId: delivery.deliveryId,
            confirmationCode: delivery.confirmationCode,
            reservationId: delivery.reservationId,
            guest: delivery.guest,
            channel: delivery.channel,
            contactVersion: delivery.contactVersion,
          },
          signal
        )
        .catch((error: unknown): DeliveryChannelResult => ({
          acked: false,
          outcome: signal.aborted ? 'CANCELLED' : 'FAILED',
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
