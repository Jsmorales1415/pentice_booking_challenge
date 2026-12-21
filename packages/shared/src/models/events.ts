import type { DeliveryChannelType } from '../constants.js';
import type { DeliveryAttempt, DeliveryRecord } from './delivery.js';
import type { GuestDeviceState } from './simulator.js';

export type DeliveryEventType =
  | 'booking.created'
  | 'booking.contact.changed'
  | 'delivery.attempt.started'
  | 'delivery.attempt.failed'
  | 'delivery.attempt.cancelled'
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
  channel?: DeliveryChannelType;
  delivery?: DeliveryRecord;
  attempt?: DeliveryAttempt;
  device?: GuestDeviceState;
}
