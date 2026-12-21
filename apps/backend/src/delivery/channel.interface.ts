import type {
  DeliveryAttemptOutcome,
  DeliveryChannelType,
  DeliveryPayload,
} from '@booking-challenge/shared';

export interface DeliveryChannelResult {
  acked: boolean;
  outcome: DeliveryAttemptOutcome;
  error?: string;
}

export interface DeliveryChannel {
  deliver(payload: DeliveryPayload, signal?: AbortSignal): Promise<DeliveryChannelResult>;
  retractUnacked?(
    deliveryId: string,
    channel: DeliveryChannelType,
    guest: string,
    reason: string
  ): void;
  markManuallyAcked?(deliveryId: string, contactVersion?: number): void;
  onGuestOnline?(listener: (guest: string, channel: DeliveryChannelType) => void): () => void;
}
