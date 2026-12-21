import type { DeliveryChannelType } from '../constants.js';
import type { ContactHistoryEntry } from './booking.js';

export type DeliveryStatus = 'PENDING' | 'IN_FLIGHT' | 'DELIVERED';

export type DeliveryAttemptOutcome =
  | 'ACKED'
  | 'FAILED'
  | 'TIMEOUT'
  | 'AWAITING_MANUAL_ACK'
  | 'CANCELLED';

export interface DeliveryAttempt {
  attemptNumber: number;
  channel: DeliveryChannelType;
  guest: string;
  contactVersion: number;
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
  channel: DeliveryChannelType;
  contactVersion: number;
}

export interface DeliveryRecord {
  deliveryId: string;
  reservationId: string;
  confirmationCode: string;
  guest: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  contactHistory: ContactHistoryEntry[];
  status: DeliveryStatus;
  attempts: DeliveryAttempt[];
  nextRetryAt: string | null;
  deliveredAt: string | null;
  stalled: boolean;
  createdAt: string;
  updatedAt: string;
}
