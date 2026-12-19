import type { GuestInboxItem } from '@booking-challenge/shared';
import { acknowledgeDelivery } from '../../api';

interface GuestInboxListProps {
  inbox: GuestInboxItem[];
  onSelectCode: (code: string) => void;
  onRefresh: () => void;
}

export function GuestInboxList({ inbox, onSelectCode, onRefresh }: GuestInboxListProps) {
  if (inbox.length === 0) {
    return <p className="muted">Inbox empty — no confirmations delivered yet.</p>;
  }

  async function handleAck(deliveryId: string) {
    await acknowledgeDelivery(deliveryId);
    onRefresh();
  }

  return (
    <div className="inbox-list">
      {inbox.map((item) => (
        <div key={item.deliveryId} className="inbox-item">
          <div className="inbox-main">
            <button
              type="button"
              className="code-pill"
              title="Verify via GET /:code"
              onClick={() => onSelectCode(item.confirmationCode)}
            >
              {item.confirmationCode}
            </button>
            <div>
              <div>
                <strong>{item.reservationId}</strong>
                {item.duplicateAttemptsSuppressed > 0 && (
                  <span className="dedupe-pill">
                    {item.duplicateAttemptsSuppressed} duplicate
                    {item.duplicateAttemptsSuppressed === 1 ? '' : 's'} suppressed
                  </span>
                )}
              </div>
              <div className="muted small">
                Received {new Date(item.receivedAt).toLocaleTimeString()} ·{' '}
                {item.ackedAt ? `ACKed ${new Date(item.ackedAt).toLocaleTimeString()}` : 'Awaiting ACK'}
              </div>
            </div>
          </div>

          <div className="row-actions">
            {!item.ackedAt && (
              <button
                type="button"
                className="btn-primary btn-small"
                onClick={() => void handleAck(item.deliveryId)}
              >
                Acknowledge
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onSelectCode(item.confirmationCode)}
            >
              Verify GET
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
