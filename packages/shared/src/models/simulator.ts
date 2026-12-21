import type { DeliveryChannelType } from '../constants.js';

export type GuestDeviceMode = 'ONLINE' | 'OFFLINE' | 'DROP_NEXT_ACK' | 'MANUAL_ACK';

export interface GuestInboxItem {
  deliveryId: string;
  confirmationCode: string;
  reservationId: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  receivedAt: string;
  ackedAt: string | null;
  duplicateAttemptsSuppressed: number;
}

export interface RetractedInboxItem {
  deliveryId: string;
  reservationId: string;
  channel: DeliveryChannelType;
  contactVersion: number;
  retractedAt: string;
  reason: string;
}

export interface GuestDeviceState {
  guest: string;
  channel: DeliveryChannelType;
  mode: GuestDeviceMode;
  simulatedLatencyMs: number;
  inbox: GuestInboxItem[];
  retractedDeliveries: RetractedInboxItem[];
  updatedAt: string;
}

export interface UpdateGuestDeviceRequest {
  mode: GuestDeviceMode;
  channel?: DeliveryChannelType;
  simulatedLatencyMs?: number;
}
