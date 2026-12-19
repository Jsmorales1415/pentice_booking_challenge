export type DeliveryStatus = 'PENDING' | 'IN_FLIGHT' | 'DELIVERED';

export type DeliveryAttemptOutcome = 'ACKED' | 'FAILED' | 'TIMEOUT' | 'AWAITING_MANUAL_ACK';

export interface DeliveryAttempt {
  attemptNumber: number;
  startedAt: string;
  finishedAt: string;
  outcome: DeliveryAttemptOutcome;
  error?: string;
  latencyMs: number;
}

export interface DeliveryPayload {
  deliveryId: string;
  confirmationCode: string;
  reservationId: string;
  guest: string;
}

export interface DeliveryRecord {
  deliveryId: string;
  reservationId: string;
  confirmationCode: string;
  guest: string;
  status: DeliveryStatus;
  attempts: DeliveryAttempt[];
  nextRetryAt: string | null;
  deliveredAt: string | null;
  stalled: boolean;
  createdAt: string;
  updatedAt: string;
}
