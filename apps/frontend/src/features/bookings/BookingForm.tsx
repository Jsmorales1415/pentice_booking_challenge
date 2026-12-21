import { useState, type FormEvent } from 'react';
import type { CreateBookingResponse, DeliveryChannelType } from '@booking-challenge/shared';
import { createBooking, type ApiResult } from '../../api';

interface BookingFormProps {
  onSubmitted: () => void;
}

export function BookingForm({ onSubmitted }: BookingFormProps) {
  const [reservationId, setReservationId] = useState('R123');
  const [channel, setChannel] = useState<DeliveryChannelType>('email');
  const [guest, setGuest] = useState('ana@example.com');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ApiResult<CreateBookingResponse> | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleChannelChange(nextChannel: DeliveryChannelType) {
    setChannel(nextChannel);
    if (nextChannel === 'sms' && guest.includes('@')) {
      setGuest('+15551234567');
    } else if (nextChannel === 'email' && !guest.includes('@')) {
      setGuest('ana@example.com');
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const response = await createBooking({ reservationId, guest, channel });
      setResult(response);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create booking');
    } finally {
      setSubmitting(false);
    }
  }

  function handleNextSample() {
    const suffix = Math.floor(100 + Math.random() * 900);
    setReservationId(`R${suffix}`);
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>1. Create Booking (POST /bookings)</h2>
        <button type="button" className="btn-ghost" onClick={handleNextSample}>
          New Reservation ID
        </button>
      </div>
      <p className="hint">
        Choose Email or SMS delivery. Confirmation codes are delivered out-of-band — never returned in this HTTP response.
      </p>

      <form onSubmit={handleSubmit} className="form-grid">
        <label>
          <span>Reservation ID</span>
          <input
            value={reservationId}
            onChange={(e) => setReservationId(e.target.value)}
            placeholder="R123"
            required
          />
        </label>
        <label>
          <span>Channel</span>
          <select
            value={channel}
            onChange={(e) => handleChannelChange(e.target.value as DeliveryChannelType)}
          >
            <option value="email">Email</option>
            <option value="sms">SMS</option>
          </select>
        </label>
        <label className="full-width">
          <span>{channel === 'sms' ? 'Guest Phone (SMS)' : 'Guest Email'}</span>
          <input
            value={guest}
            onChange={(e) => setGuest(e.target.value)}
            placeholder={channel === 'sms' ? '+15551234567' : 'ana@example.com'}
            required
          />
        </label>
        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? 'Submitting...' : 'POST /bookings'}
          </button>
        </div>
      </form>

      {error && <div className="alert-error">{error}</div>}
      {result && (
        <div className="response-box">
          <div className="response-meta">
            HTTP {result.status} {result.data.idempotentReplay ? '(Idempotent Replay)' : '(Accepted)'}
          </div>
          <pre>{JSON.stringify(result.data, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
