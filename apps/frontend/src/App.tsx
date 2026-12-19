import { useCallback, useEffect, useState } from 'react';
import type { DeliveryEvent, DeliveryRecord, GuestDeviceState } from '@booking-challenge/shared';
import {
  API_BASE_URL,
  listDeliveries,
  listGuestDevices,
  listRecentEvents,
  useDeliveryEvents,
} from './api';
import { BookingForm, CodeLookupCard } from './features/bookings';
import { DeliveryList } from './features/deliveries';
import { GuestDevicePanel } from './features/simulator';

export function App() {
  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>([]);
  const [devices, setDevices] = useState<GuestDeviceState[]>([]);
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [selectedCode, setSelectedCode] = useState('');

  const refreshAll = useCallback(async () => {
    try {
      const [nextDeliveries, nextDevices, nextEvents] = await Promise.all([
        listDeliveries(),
        listGuestDevices(),
        listRecentEvents(),
      ]);
      setDeliveries(nextDeliveries);
      setDevices(nextDevices);
      setEvents(nextEvents.slice(0, 15));
    } catch {
      // Backend might still be starting up
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useDeliveryEvents((event) => {
    setEvents((prev) => [event, ...prev].slice(0, 15));
    void refreshAll();
  });

  return (
    <div className="page">
      <header className="topbar">
        <div>
          <h1>Booking Confirmation Delivery</h1>
          <p className="subtitle">
            Out-of-band resilient delivery console &amp; simulated guest device
          </p>
        </div>
        <a
          className="btn-secondary"
          href={`${API_BASE_URL}/docs`}
          target="_blank"
          rel="noreferrer"
        >
          Open Swagger UI (/docs)
        </a>
      </header>

      <main className="layout">
        <div className="column">
          <BookingForm onSubmitted={() => void refreshAll()} />
          <CodeLookupCard selectedCode={selectedCode} />
          <DeliveryList deliveries={deliveries} onRefresh={() => void refreshAll()} />
        </div>

        <div className="column">
          <GuestDevicePanel
            devices={devices}
            onSelectCode={setSelectedCode}
            onRefresh={() => void refreshAll()}
          />

          <section className="card">
            <div className="card-header">
              <h2>Live Event Stream (SSE)</h2>
            </div>
            {events.length === 0 ? (
              <p className="muted">Waiting for delivery events...</p>
            ) : (
              <ul className="event-log">
                {events.map((event) => (
                  <li key={event.id}>
                    <span className="muted small">
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </span>{' '}
                    <span className="event-type">{event.type}</span> — {event.summary}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
