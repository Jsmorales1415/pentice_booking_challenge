import {
  formatContactKey,
  inferChannelFromContact,
  normalizeContactTarget,
  type DeliveryChannelType,
  type DeliveryPayload,
  type GuestDeviceMode,
  type GuestDeviceState,
  type GuestInboxItem,
  type RetractedInboxItem,
} from '@booking-challenge/shared';
import type { EventBus } from '../services/event-bus.js';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) {
    return Promise.resolve(Boolean(signal?.aborted));
  }
  if (signal?.aborted) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(true);
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(Boolean(signal?.aborted));
    }, ms);
    timer.unref?.();

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function cloneDevice(device: GuestDeviceState): GuestDeviceState {
  return structuredClone(device);
}

/**
 * Synthetic out-of-band guest channel & simulated guest device registry supporting
 * both Email and SMS endpoints.
 *
 * - Implements an Idempotent Receiver: each endpoint deduplicates by deliveryId so
 *   retries after a lost ACK never surface the same confirmation twice.
 * - Supports pre-delivery AbortSignal cancellation and Option-A un-ACKed retraction
 *   when a guest redirects their contact before acknowledging.
 */
export class GuestDeviceSimulator implements DeliveryChannel {
  private readonly devices = new Map<string, GuestDeviceState>();
  private readonly onlineListeners = new Set<
    (guest: string, channel: DeliveryChannelType) => void
  >();

  constructor(
    private readonly eventBus: EventBus,
    private readonly defaultLatencyMs: number = 120
  ) {}

  getOrCreateDevice(guest: string, channel?: DeliveryChannelType): GuestDeviceState {
    const resolvedChannel = channel ?? inferChannelFromContact(guest);
    const normalizedGuest = normalizeContactTarget(guest, resolvedChannel);
    const key = formatContactKey(resolvedChannel, normalizedGuest);

    const existing = this.devices.get(key);
    if (existing) {
      return existing;
    }

    const created: GuestDeviceState = {
      guest: normalizedGuest,
      channel: resolvedChannel,
      mode: 'ONLINE',
      simulatedLatencyMs: this.defaultLatencyMs,
      inbox: [],
      retractedDeliveries: [],
      updatedAt: new Date().toISOString(),
    };
    this.devices.set(key, created);
    return created;
  }

  listDevices(): GuestDeviceState[] {
    return Array.from(this.devices.values())
      .map(cloneDevice)
      .sort((a, b) =>
        `${a.channel}:${a.guest}`.localeCompare(`${b.channel}:${b.guest}`)
      );
  }

  getDevice(guest: string, channel?: DeliveryChannelType): GuestDeviceState | null {
    const resolvedChannel = channel ?? inferChannelFromContact(guest);
    const key = formatContactKey(resolvedChannel, guest);
    const found = this.devices.get(key);
    return found ? cloneDevice(found) : null;
  }

  setDeviceState(
    guest: string,
    mode: GuestDeviceMode,
    simulatedLatencyMs?: number,
    channel?: DeliveryChannelType
  ): GuestDeviceState {
    const device = this.getOrCreateDevice(guest, channel);
    const previousMode = device.mode;

    device.mode = mode;
    if (simulatedLatencyMs !== undefined) {
      device.simulatedLatencyMs = simulatedLatencyMs;
    }
    device.updatedAt = new Date().toISOString();

    const snapshot = cloneDevice(device);
    this.eventBus.emit('device.state.changed', {
      guest: device.guest,
      channel: device.channel,
      device: snapshot,
      summary: `${device.channel.toUpperCase()} endpoint "${device.guest}" mode set to ${mode}`,
    });

    if (mode === 'ONLINE' && previousMode !== 'ONLINE') {
      for (const listener of this.onlineListeners) {
        listener(device.guest, device.channel);
      }
    }

    return snapshot;
  }

  onGuestOnline(
    listener: (guest: string, channel: DeliveryChannelType) => void
  ): () => void {
    this.onlineListeners.add(listener);
    return () => {
      this.onlineListeners.delete(listener);
    };
  }

  async deliver(
    payload: DeliveryPayload,
    signal?: AbortSignal
  ): Promise<DeliveryChannelResult> {
    if (signal?.aborted) {
      return {
        acked: false,
        outcome: 'CANCELLED',
        error: 'Delivery cancelled before dispatch due to contact change',
      };
    }

    const device = this.getOrCreateDevice(payload.guest, payload.channel);

    if (device.mode === 'OFFLINE') {
      if (device.simulatedLatencyMs > 0) {
        const aborted = await sleepWithAbort(Math.min(device.simulatedLatencyMs, 50), signal);
        if (aborted) {
          return {
            acked: false,
            outcome: 'CANCELLED',
            error: 'Delivery aborted due to contact change',
          };
        }
      }
      return {
        acked: false,
        outcome: 'FAILED',
        error: `${device.channel.toUpperCase()} endpoint "${device.guest}" is currently OFFLINE`,
      };
    }

    if (device.simulatedLatencyMs > 0) {
      const aborted = await sleepWithAbort(device.simulatedLatencyMs, signal);
      if (aborted) {
        return {
          acked: false,
          outcome: 'CANCELLED',
          error: 'Delivery aborted in transit due to contact change',
        };
      }
    }

    // Final abort check before committing to the simulated guest inbox
    if (signal?.aborted) {
      return {
        acked: false,
        outcome: 'CANCELLED',
        error: 'Delivery aborted before receipt due to contact change',
      };
    }

    // Re-read mode after async transit in case the device went offline mid-flight
    const modeAfterTransit: GuestDeviceMode = this.getOrCreateDevice(
      payload.guest,
      payload.channel
    ).mode;
    if (modeAfterTransit === 'OFFLINE') {
      return {
        acked: false,
        outcome: 'FAILED',
        error: `${device.channel.toUpperCase()} endpoint "${device.guest}" went OFFLINE during delivery`,
      };
    }

    const now = new Date().toISOString();
    const existingItem = device.inbox.find((item) => item.deliveryId === payload.deliveryId);

    if (existingItem) {
      // Idempotent receiver: never show the confirmation to the guest a second time.
      existingItem.duplicateAttemptsSuppressed += 1;
      existingItem.contactVersion = payload.contactVersion;
      device.updatedAt = now;

      this.eventBus.emit('device.duplicate_suppressed', {
        deliveryId: payload.deliveryId,
        reservationId: payload.reservationId,
        guest: device.guest,
        channel: device.channel,
        device: cloneDevice(device),
        summary: `${device.channel.toUpperCase()} endpoint "${device.guest}" suppressed duplicate delivery for ${payload.reservationId} (code ${payload.confirmationCode})`,
      });
    } else {
      const inboxItem: GuestInboxItem = {
        deliveryId: payload.deliveryId,
        confirmationCode: payload.confirmationCode,
        reservationId: payload.reservationId,
        channel: payload.channel,
        contactVersion: payload.contactVersion,
        receivedAt: now,
        ackedAt: null,
        duplicateAttemptsSuppressed: 0,
      };
      device.inbox.unshift(inboxItem);
      device.updatedAt = now;
    }

    const targetItem = device.inbox.find((item) => item.deliveryId === payload.deliveryId)!;

    if (device.mode === 'DROP_NEXT_ACK') {
      device.mode = 'ONLINE';
      device.updatedAt = now;

      this.eventBus.emit('device.state.changed', {
        guest: device.guest,
        channel: device.channel,
        device: cloneDevice(device),
        summary: `${device.channel.toUpperCase()} "${device.guest}" received confirmation, but ACK was dropped in transit (auto-switched to ONLINE)`,
      });

      return {
        acked: false,
        outcome: 'TIMEOUT',
        error: 'ACK lost in transit after guest device received confirmation',
      };
    }

    if (device.mode === 'MANUAL_ACK') {
      this.eventBus.emit('device.state.changed', {
        guest: device.guest,
        channel: device.channel,
        device: cloneDevice(device),
        summary: `${device.channel.toUpperCase()} "${device.guest}" received confirmation for ${payload.reservationId}; awaiting manual ACK`,
      });

      return {
        acked: false,
        outcome: 'AWAITING_MANUAL_ACK',
        error: 'Delivered to guest device; awaiting manual acknowledgement',
      };
    }

    targetItem.ackedAt = targetItem.ackedAt ?? now;
    device.updatedAt = now;

    this.eventBus.emit('device.state.changed', {
      guest: device.guest,
      channel: device.channel,
      device: cloneDevice(device),
      summary: `${device.channel.toUpperCase()} "${device.guest}" acknowledged confirmation ${payload.confirmationCode} for ${payload.reservationId}`,
    });

    return {
      acked: true,
      outcome: 'ACKED',
    };
  }

  retractUnacked(
    deliveryId: string,
    channel: DeliveryChannelType,
    guest: string,
    reason: string
  ): void {
    const key = formatContactKey(channel, guest);
    const device = this.devices.get(key);
    if (!device) {
      return;
    }

    const index = device.inbox.findIndex(
      (item) => item.deliveryId === deliveryId && item.ackedAt === null
    );
    if (index === -1) {
      return;
    }

    const [removed] = device.inbox.splice(index, 1);
    const now = new Date().toISOString();
    const retracted: RetractedInboxItem = {
      deliveryId: removed.deliveryId,
      reservationId: removed.reservationId,
      channel: removed.channel,
      contactVersion: removed.contactVersion,
      retractedAt: now,
      reason,
    };
    device.retractedDeliveries.unshift(retracted);
    device.updatedAt = now;

    this.eventBus.emit('device.state.changed', {
      guest: device.guest,
      channel: device.channel,
      device: cloneDevice(device),
      summary: `Retracted un-ACKed confirmation for ${removed.reservationId} from ${device.channel.toUpperCase()} "${device.guest}" (${reason})`,
    });
  }

  markManuallyAcked(deliveryId: string, contactVersion?: number): void {
    const now = new Date().toISOString();
    for (const device of this.devices.values()) {
      const item = device.inbox.find(
        (entry) =>
          entry.deliveryId === deliveryId &&
          (contactVersion === undefined || entry.contactVersion === contactVersion)
      );
      if (item) {
        if (!item.ackedAt) {
          item.ackedAt = now;
          device.updatedAt = now;
          this.eventBus.emit('device.state.changed', {
            guest: device.guest,
            channel: device.channel,
            device: cloneDevice(device),
            summary: `${device.channel.toUpperCase()} "${device.guest}" manually acknowledged ${item.confirmationCode} for ${item.reservationId}`,
          });
        }
        return;
      }
    }
  }
}
