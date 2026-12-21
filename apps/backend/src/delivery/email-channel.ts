import type { DeliveryChannelType, DeliveryPayload } from '@booking-challenge/shared';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';
import type { GuestDeviceSimulator } from './guest-device-simulator.js';

/**
 * Simulated Email delivery adapter.
 * In production this wraps SMTP / SendGrid / SES while keeping the same DeliveryChannel contract.
 */
export class EmailDeliveryChannel implements DeliveryChannel {
  constructor(private readonly simulator: GuestDeviceSimulator) {}

  async deliver(payload: DeliveryPayload, signal?: AbortSignal): Promise<DeliveryChannelResult> {
    return this.simulator.deliver({ ...payload, channel: 'email' }, signal);
  }

  retractUnacked(
    deliveryId: string,
    _channel: DeliveryChannelType,
    guest: string,
    reason: string
  ): void {
    this.simulator.retractUnacked(deliveryId, 'email', guest, reason);
  }

  markManuallyAcked(deliveryId: string, contactVersion?: number): void {
    this.simulator.markManuallyAcked(deliveryId, contactVersion);
  }
}
