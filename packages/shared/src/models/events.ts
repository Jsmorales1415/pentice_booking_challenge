import type { DeliveryAttempt, DeliveryRecord } from './delivery.js';
import type { GuestDeviceState } from './simulator.js';

export type DeliveryEventType =
  | 'booking.created'
  | 'delivery.attempt.started'
  | 'delivery.attempt.failed'
  | 'delivery.delivered'
  | 'delivery.stalled'
  | 'device.duplicate_suppressed'
  | 'device.state.changed';

export interface DeliveryEvent {
  id: string;
  type: DeliveryEventType;
  timestamp: string;
  summary: string;
  deliveryId?: string;
  reservationId?: string;
  guest?: string;
  delivery?: DeliveryRecord;
  attempt?: DeliveryAttempt;
  device?: GuestDeviceState;
}
