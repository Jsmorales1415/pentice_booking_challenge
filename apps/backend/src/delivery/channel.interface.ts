import type { DeliveryAttemptOutcome, DeliveryPayload } from '@booking-challenge/shared';

export interface DeliveryChannelResult {
  acked: boolean;
  outcome: DeliveryAttemptOutcome;
  error?: string;
}

export interface DeliveryChannel {
  deliver(payload: DeliveryPayload): Promise<DeliveryChannelResult>;
  markManuallyAcked?(deliveryId: string): void;
  onGuestOnline?(listener: (guest: string) => void): () => void;
}
