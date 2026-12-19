import type {
  DeliveryPayload,
  GuestDeviceMode,
  GuestDeviceState,
  GuestInboxItem,
} from '@booking-challenge/shared';
import type { EventBus } from '../services/event-bus.js';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cloneDevice(device: GuestDeviceState): GuestDeviceState {
  return structuredClone(device);
}

/**
 * Synthetic out-of-band guest channel & simulated guest device registry.
 *
 * Implements an Idempotent Receiver: each simulated guest device tracks seen deliveryIds
 * so that if an ACK is lost in transit and the server retries, the guest never receives
 * a duplicate confirmation — the device silently suppresses the duplicate and re-emits ACK.
 */
export class GuestDeviceSimulator implements DeliveryChannel {
  private readonly devices = new Map<string, GuestDeviceState>();
  private readonly onlineListeners = new Set<(guest: string) => void>();

  constructor(
    private readonly eventBus: EventBus,
    private readonly defaultLatencyMs: number = 120
  ) {}

  getOrCreateDevice(guest: string): GuestDeviceState {
    const existing = this.devices.get(guest);
    if (existing) {
      return existing;
    }

    const created: GuestDeviceState = {
      guest,
      mode: 'ONLINE',
      simulatedLatencyMs: this.defaultLatencyMs,
      inbox: [],
      updatedAt: new Date().toISOString(),
    };
    this.devices.set(guest, created);
    return created;
  }

  listDevices(): GuestDeviceState[] {
    return Array.from(this.devices.values())
      .map(cloneDevice)
      .sort((a, b) => a.guest.localeCompare(b.guest));
  }

  getDevice(guest: string): GuestDeviceState | null {
    const found = this.devices.get(guest);
    return found ? cloneDevice(found) : null;
  }

  setDeviceState(
    guest: string,
    mode: GuestDeviceMode,
    simulatedLatencyMs?: number
  ): GuestDeviceState {
    const device = this.getOrCreateDevice(guest);
    const previousMode = device.mode;

    device.mode = mode;
    if (simulatedLatencyMs !== undefined) {
      device.simulatedLatencyMs = simulatedLatencyMs;
    }
    device.updatedAt = new Date().toISOString();

    const snapshot = cloneDevice(device);
    this.eventBus.emit('device.state.changed', {
      guest,
      device: snapshot,
      summary: `Guest device "${guest}" mode set to ${mode}`,
    });

    if (mode === 'ONLINE' && previousMode !== 'ONLINE') {
      for (const listener of this.onlineListeners) {
        listener(guest);
      }
    }

    return snapshot;
  }

  onGuestOnline(listener: (guest: string) => void): () => void {
    this.onlineListeners.add(listener);
    return () => {
      this.onlineListeners.delete(listener);
    };
  }

  async deliver(payload: DeliveryPayload): Promise<DeliveryChannelResult> {
    const device = this.getOrCreateDevice(payload.guest);

    if (device.mode === 'OFFLINE') {
      if (device.simulatedLatencyMs > 0) {
        await sleep(Math.min(device.simulatedLatencyMs, 50));
      }
      return {
        acked: false,
        outcome: 'FAILED',
        error: `Guest device for "${payload.guest}" is currently OFFLINE`,
      };
    }

    if (device.simulatedLatencyMs > 0) {
      await sleep(device.simulatedLatencyMs);
    }

    // Re-read mode after async transit in case the device went offline mid-flight
    const modeAfterTransit: GuestDeviceMode = this.getOrCreateDevice(payload.guest).mode;
    if (modeAfterTransit === 'OFFLINE') {
      return {
        acked: false,
        outcome: 'FAILED',
        error: `Guest device for "${payload.guest}" went OFFLINE during delivery`,
      };
    }

    const now = new Date().toISOString();
    const existingItem = device.inbox.find((item) => item.deliveryId === payload.deliveryId);

    if (existingItem) {
      // Idempotent receiver: never show the confirmation to the guest a second time.
      existingItem.duplicateAttemptsSuppressed += 1;
      device.updatedAt = now;

      this.eventBus.emit('device.duplicate_suppressed', {
        deliveryId: payload.deliveryId,
        reservationId: payload.reservationId,
        guest: payload.guest,
        device: cloneDevice(device),
        summary: `Guest "${payload.guest}" suppressed duplicate delivery for ${payload.reservationId} (code ${payload.confirmationCode})`,
      });
    } else {
      const inboxItem: GuestInboxItem = {
        deliveryId: payload.deliveryId,
        confirmationCode: payload.confirmationCode,
        reservationId: payload.reservationId,
        receivedAt: now,
        ackedAt: null,
        duplicateAttemptsSuppressed: 0,
      };
      device.inbox.unshift(inboxItem);
      device.updatedAt = now;
    }

    const targetItem = device.inbox.find((item) => item.deliveryId === payload.deliveryId)!;

    if (device.mode === 'DROP_NEXT_ACK') {
      // Simulate ACK lost on the network after the device already received the confirmation.
      // Automatically return device to ONLINE so the next server retry proves deduplication + ACK recovery.
      device.mode = 'ONLINE';
      device.updatedAt = now;

      this.eventBus.emit('device.state.changed', {
        guest: payload.guest,
        device: cloneDevice(device),
        summary: `Guest "${payload.guest}" received confirmation, but ACK was dropped in transit (device auto-switched to ONLINE)`,
      });

      return {
        acked: false,
        outcome: 'TIMEOUT',
        error: 'ACK lost in transit after guest device received confirmation',
      };
    }

    if (device.mode === 'MANUAL_ACK') {
      this.eventBus.emit('device.state.changed', {
        guest: payload.guest,
        device: cloneDevice(device),
        summary: `Guest "${payload.guest}" received confirmation for ${payload.reservationId}; awaiting manual ACK`,
      });

      return {
        acked: false,
        outcome: 'AWAITING_MANUAL_ACK',
        error: 'Delivered to guest device; awaiting manual acknowledgement',
      };
    }

    // ONLINE mode: acknowledge immediately
    targetItem.ackedAt = targetItem.ackedAt ?? now;
    device.updatedAt = now;

    this.eventBus.emit('device.state.changed', {
      guest: payload.guest,
      device: cloneDevice(device),
      summary: `Guest "${payload.guest}" acknowledged confirmation ${payload.confirmationCode} for ${payload.reservationId}`,
    });

    return {
      acked: true,
      outcome: 'ACKED',
    };
  }

  markManuallyAcked(deliveryId: string): void {
    const now = new Date().toISOString();
    for (const device of this.devices.values()) {
      const item = device.inbox.find((entry) => entry.deliveryId === deliveryId);
      if (item) {
        if (!item.ackedAt) {
          item.ackedAt = now;
          device.updatedAt = now;
          this.eventBus.emit('device.state.changed', {
            guest: device.guest,
            device: cloneDevice(device),
            summary: `Guest "${device.guest}" manually acknowledged ${item.confirmationCode} for ${item.reservationId}`,
          });
        }
        return;
      }
    }
  }
}
