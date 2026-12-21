import type { DeliveryChannelType, DeliveryPayload } from '@booking-challenge/shared';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';
import type { GuestDeviceSimulator } from './guest-device-simulator.js';

/**
 * Simulated SMS delivery adapter.
 * In production this wraps Twilio / Vonage / SNS while keeping the same DeliveryChannel contract.
 */
export class SmsDeliveryChannel implements DeliveryChannel {
  constructor(private readonly simulator: GuestDeviceSimulator) {}

  async deliver(payload: DeliveryPayload, signal?: AbortSignal): Promise<DeliveryChannelResult> {
    return this.simulator.deliver({ ...payload, channel: 'sms' }, signal);
  }

  retractUnacked(
    deliveryId: string,
    _channel: DeliveryChannelType,
    guest: string,
    reason: string
  ): void {
    this.simulator.retractUnacked(deliveryId, 'sms', guest, reason);
  }

  markManuallyAcked(deliveryId: string, contactVersion?: number): void {
    this.simulator.markManuallyAcked(deliveryId, contactVersion);
  }
}
