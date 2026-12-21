import { useState, type FormEvent } from 'react';
import type { DeliveryChannelType } from '@booking-challenge/shared';
import { changeBookingContact } from '../../api';

interface ChangeContactFormProps {
  reservationId: string;
  currentChannel: DeliveryChannelType;
  currentGuest: string;
  onUpdated: () => void;
  onCancel: () => void;
}

export function ChangeContactForm({
  reservationId,
  currentChannel,
  currentGuest,
  onUpdated,
  onCancel,
}: ChangeContactFormProps) {
  const defaultNextChannel: DeliveryChannelType = currentChannel === 'email' ? 'sms' : 'email';
  const [channel, setChannel] = useState<DeliveryChannelType>(defaultNextChannel);
  const [guest, setGuest] = useState(
    defaultNextChannel === 'sms' ? '+15559990001' : 'new@example.com'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleChannelSwitch(next: DeliveryChannelType) {
    setChannel(next);
    if (next === 'sms' && guest.includes('@')) {
      setGuest('+15559990001');
    } else if (next === 'email' && !guest.includes('@')) {
      setGuest('new@example.com');
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      await changeBookingContact(reservationId, { guest, channel });
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change contact');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="contact-edit-box">
      <div className="muted small">
        Redirecting from {currentChannel.toUpperCase()} ({currentGuest}) — old contact will be cancelled.
      </div>
      <form onSubmit={handleSubmit} className="inline-form">
        <select
          value={channel}
          onChange={(e) => handleChannelSwitch(e.target.value as DeliveryChannelType)}
        >
          <option value="sms">SMS</option>
          <option value="email">Email</option>
        </select>
        <input
          value={guest}
          onChange={(e) => setGuest(e.target.value)}
          placeholder={channel === 'sms' ? '+15559990001' : 'new@example.com'}
          required
        />
        <button type="submit" className="btn-primary btn-small" disabled={submitting}>
          {submitting ? 'Redirecting...' : 'PATCH Contact'}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </form>
      {error && <div className="alert-error">{error}</div>}
    </div>
  );
}
