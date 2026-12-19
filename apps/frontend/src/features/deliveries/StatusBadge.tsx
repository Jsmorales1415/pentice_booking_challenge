import type { DeliveryStatus, GuestDeviceMode } from '@booking-challenge/shared';

interface StatusBadgeProps {
  status: DeliveryStatus | GuestDeviceMode | 'STALLED';
}

const STYLE_MAP: Record<StatusBadgeProps['status'], string> = {
  DELIVERED: 'badge badge-success',
  ONLINE: 'badge badge-success',
  IN_FLIGHT: 'badge badge-info',
  PENDING: 'badge badge-warn',
  MANUAL_ACK: 'badge badge-info',
  DROP_NEXT_ACK: 'badge badge-warn',
  OFFLINE: 'badge badge-danger',
  STALLED: 'badge badge-danger',
};

export function StatusBadge({ status }: StatusBadgeProps) {
  return <span className={STYLE_MAP[status]}>{status.replace(/_/g, ' ')}</span>;
}
