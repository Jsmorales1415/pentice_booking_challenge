import type { DeliveryChannelType, DeliveryPayload } from '@booking-challenge/shared';
import type { DeliveryChannel, DeliveryChannelResult } from './channel.interface.js';
import { EmailDeliveryChannel } from './email-channel.js';
import type { GuestDeviceSimulator } from './guest-device-simulator.js';
import { SmsDeliveryChannel } from './sms-channel.js';

/**
 * Routes each delivery payload to the guest's active channel adapter (Email or SMS).
 */
export class MultiChannelRouter implements DeliveryChannel {
  private readonly channels: Record<DeliveryChannelType, DeliveryChannel>;

  constructor(private readonly simulator: GuestDeviceSimulator) {
    this.channels = {
      email: new EmailDeliveryChannel(simulator),
      sms: new SmsDeliveryChannel(simulator),
    };
  }

  async deliver(payload: DeliveryPayload, signal?: AbortSignal): Promise<DeliveryChannelResult> {
    const adapter = this.channels[payload.channel];
    return adapter.deliver(payload, signal);
  }

  retractUnacked(
    deliveryId: string,
    channel: DeliveryChannelType,
    guest: string,
    reason: string
  ): void {
    this.channels[channel].retractUnacked?.(deliveryId, channel, guest, reason);
  }

  markManuallyAcked(deliveryId: string, contactVersion?: number): void {
    this.simulator.markManuallyAcked(deliveryId, contactVersion);
  }

  onGuestOnline(listener: (guest: string, channel: DeliveryChannelType) => void): () => void {
    return this.simulator.onGuestOnline(listener);
  }
}
