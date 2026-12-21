import type { DeliveryAttempt } from '@booking-challenge/shared';

interface DeliveryAttemptTimelineProps {
  attempts: DeliveryAttempt[];
}

export function DeliveryAttemptTimeline({ attempts }: DeliveryAttemptTimelineProps) {
  if (attempts.length === 0) {
    return <p className="muted">No delivery attempts recorded yet.</p>;
  }

  return (
    <ul className="timeline">
      {attempts.map((attempt) => (
        <li key={attempt.attemptNumber} className="timeline-item">
          <strong>#{attempt.attemptNumber}</strong>
          <span className="channel-pill">
            {attempt.channel.toUpperCase()} v{attempt.contactVersion}
          </span>
          <span className="muted">{attempt.guest}</span>
          <span className={`outcome outcome-${attempt.outcome.toLowerCase()}`}>
            {attempt.outcome}
          </span>
          <span className="muted">{attempt.latencyMs}ms</span>
          <span className="muted">{new Date(attempt.finishedAt).toLocaleTimeString()}</span>
          {attempt.error && <div className="timeline-error">{attempt.error}</div>}
        </li>
      ))}
    </ul>
  );
}
