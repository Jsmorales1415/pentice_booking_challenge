import { useEffect, useState, type FormEvent } from 'react';
import type { BookingRecord } from '@booking-challenge/shared';
import { lookupBookingByCode } from '../../api';

interface CodeLookupCardProps {
  selectedCode: string;
}

export function CodeLookupCard({ selectedCode }: CodeLookupCardProps) {
  const [code, setCode] = useState(selectedCode);
  const [loading, setLoading] = useState(false);
  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedCode) {
      setCode(selectedCode);
      void performLookup(selectedCode);
    }
  }, [selectedCode]);

  async function performLookup(targetCode: string) {
    if (!targetCode.trim()) return;
    setLoading(true);
    setError(null);
    setBooking(null);

    try {
      const res = await lookupBookingByCode(targetCode);
      setBooking(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void performLookup(code);
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>2. Verify Code Lookup (GET /:code)</h2>
      </div>
      <form onSubmit={handleSubmit} className="inline-form">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Enter 5-char code (e.g. a2b34)"
          maxLength={5}
          required
        />
        <button type="submit" className="btn-secondary" disabled={loading}>
          {loading ? 'Looking up...' : 'GET /:code'}
        </button>
      </form>

      {error && <div className="alert-error">{error}</div>}
      {booking && (
        <div className="response-box">
          <div className="response-meta">HTTP 200 OK</div>
          <pre>{JSON.stringify(booking, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
