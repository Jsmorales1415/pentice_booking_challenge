export type GuestDeviceMode = 'ONLINE' | 'OFFLINE' | 'DROP_NEXT_ACK' | 'MANUAL_ACK';

export interface GuestInboxItem {
  deliveryId: string;
  confirmationCode: string;
  reservationId: string;
  receivedAt: string;
  ackedAt: string | null;
  duplicateAttemptsSuppressed: number;
}

export interface GuestDeviceState {
  guest: string;
  mode: GuestDeviceMode;
  simulatedLatencyMs: number;
  inbox: GuestInboxItem[];
  updatedAt: string;
}

export interface UpdateGuestDeviceRequest {
  mode: GuestDeviceMode;
  simulatedLatencyMs?: number;
}
