import { useState } from 'react';
import type { DeliveryRecord } from '@booking-challenge/shared';
import { acknowledgeDelivery, retryDelivery } from '../../api';
import { DeliveryAttemptTimeline } from './DeliveryAttemptTimeline';
import { StatusBadge } from './StatusBadge';

interface DeliveryListProps {
  deliveries: DeliveryRecord[];
  onRefresh: () => void;
}

export function DeliveryList({ deliveries, onRefresh }: DeliveryListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function handleRetry(deliveryId: string) {
    await retryDelivery(deliveryId);
    onRefresh();
  }

  async function handleAck(deliveryId: string) {
    await acknowledgeDelivery(deliveryId);
    onRefresh();
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>3. Outbox &amp; Delivery Queue ({deliveries.length})</h2>
        <button type="button" className="btn-ghost" onClick={onRefresh}>
          Refresh
        </button>
      </div>

      {deliveries.length === 0 ? (
        <p className="muted">No bookings yet. Submit a booking above to watch out-of-band delivery.</p>
      ) : (
        <div className="delivery-list">
          {deliveries.map((delivery) => {
            const isExpanded = expandedId === delivery.deliveryId;
            return (
              <div key={delivery.deliveryId} className="delivery-row">
                <div className="delivery-summary">
                  <div>
                    <div className="delivery-title">
                      <strong>{delivery.reservationId}</strong>
                      <span className="muted">{delivery.guest}</span>
                      <StatusBadge status={delivery.status} />
                      {delivery.stalled && delivery.status !== 'DELIVERED' && (
                        <StatusBadge status="STALLED" />
                      )}
                    </div>
                    <div className="delivery-meta">
                      <span>Attempts: {delivery.attempts.length}</span>
                      {delivery.nextRetryAt && delivery.status !== 'DELIVERED' && (
                        <span>
                          Next retry: {new Date(delivery.nextRetryAt).toLocaleTimeString()}
                        </span>
                      )}
                      {delivery.deliveredAt && (
                        <span>
                          Delivered: {new Date(delivery.deliveredAt).toLocaleTimeString()}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="row-actions">
                    {delivery.status !== 'DELIVERED' && (
                      <>
                        <button
                          type="button"
                          className="btn-small"
                          onClick={() => void handleRetry(delivery.deliveryId)}
                        >
                          Retry Now
                        </button>
                        <button
                          type="button"
                          className="btn-small"
                          onClick={() => void handleAck(delivery.deliveryId)}
                        >
                          Force ACK
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setExpandedId(isExpanded ? null : delivery.deliveryId)}
                    >
                      {isExpanded ? 'Hide Log' : 'Attempts'}
                    </button>
                  </div>
                </div>

                {isExpanded && <DeliveryAttemptTimeline attempts={delivery.attempts} />}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
