import { useEffect, useRef } from 'react';
import type { DeliveryEvent } from '@booking-challenge/shared';
import { API_BASE_URL } from './client';

export function useDeliveryEvents(onEvent: (event: DeliveryEvent) => void): void {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    const source = new EventSource(`${API_BASE_URL}/api/events`);

    source.onmessage = (message) => {
      try {
        const parsed = JSON.parse(message.data) as DeliveryEvent;
        callbackRef.current(parsed);
      } catch {
        // Ignore malformed or heartbeat frames
      }
    };

    return () => {
      source.close();
    };
  }, []);
}
