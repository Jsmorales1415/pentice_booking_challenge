import type {
  BookingRecord,
  ChangeContactRequest,
  ChangeContactResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  DeliveryChannelType,
  DeliveryEvent,
  DeliveryRecord,
  GuestDeviceMode,
  GuestDeviceState,
} from '@booking-challenge/shared';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:3000';

export interface ApiResult<T> {
  status: number;
  data: T;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof payload?.message === 'string'
        ? payload.message
        : `Request failed with status ${res.status}`;
    throw new Error(`${res.status}: ${message}`);
  }

  return { status: res.status, data: payload as T };
}

export function createBooking(input: CreateBookingRequest): Promise<ApiResult<CreateBookingResponse>> {
  return requestJson<CreateBookingResponse>('/bookings', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function changeBookingContact(
  reservationId: string,
  input: ChangeContactRequest
): Promise<ApiResult<ChangeContactResponse>> {
  return requestJson<ChangeContactResponse>(
    `/bookings/${encodeURIComponent(reservationId.trim())}/contact`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
}

export function lookupBookingByCode(code: string): Promise<ApiResult<BookingRecord>> {
  return requestJson<BookingRecord>(`/${encodeURIComponent(code.trim())}`);
}

export async function listDeliveries(): Promise<DeliveryRecord[]> {
  const res = await requestJson<{ deliveries: DeliveryRecord[] }>('/api/deliveries');
  return res.data.deliveries;
}

export async function acknowledgeDelivery(
  deliveryId: string,
  contactVersion?: number
): Promise<DeliveryRecord> {
  const res = await requestJson<DeliveryRecord>(
    `/api/deliveries/${encodeURIComponent(deliveryId)}/ack`,
    {
      method: 'POST',
      body: JSON.stringify(contactVersion !== undefined ? { contactVersion } : {}),
    }
  );
  return res.data;
}

export async function retryDelivery(deliveryId: string): Promise<DeliveryRecord> {
  const res = await requestJson<DeliveryRecord>(
    `/api/deliveries/${encodeURIComponent(deliveryId)}/retry`,
    { method: 'POST' }
  );
  return res.data;
}

export async function listGuestDevices(): Promise<GuestDeviceState[]> {
  const res = await requestJson<{ guests: GuestDeviceState[] }>('/api/simulator/guests');
  return res.data.guests;
}

export async function updateGuestDeviceMode(
  guest: string,
  mode: GuestDeviceMode,
  channel?: DeliveryChannelType
): Promise<GuestDeviceState> {
  const res = await requestJson<GuestDeviceState>(
    `/api/simulator/guests/${encodeURIComponent(guest.trim())}`,
    {
      method: 'PUT',
      body: JSON.stringify({ mode, ...(channel ? { channel } : {}) }),
    }
  );
  return res.data;
}

export async function listRecentEvents(): Promise<DeliveryEvent[]> {
  const res = await requestJson<{ events: DeliveryEvent[] }>('/api/events/recent');
  return res.data.events;
}
