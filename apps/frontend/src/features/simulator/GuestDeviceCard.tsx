import type { GuestDeviceMode, GuestDeviceState } from '@booking-challenge/shared';
import { updateGuestDeviceMode } from '../../api';
import { StatusBadge } from '../deliveries';
import { GuestInboxList } from './GuestInboxList';

interface GuestDeviceCardProps {
  device: GuestDeviceState;
  onSelectCode: (code: string) => void;
  onRefresh: () => void;
}

const MODES: { value: GuestDeviceMode; label: string }[] = [
  { value: 'ONLINE', label: 'Online' },
  { value: 'OFFLINE', label: 'Offline' },
  { value: 'DROP_NEXT_ACK', label: 'Drop Next ACK' },
  { value: 'MANUAL_ACK', label: 'Manual ACK' },
];

export function GuestDeviceCard({ device, onSelectCode, onRefresh }: GuestDeviceCardProps) {
  async function handleModeChange(mode: GuestDeviceMode) {
    await updateGuestDeviceMode(device.guest, mode);
    onRefresh();
  }

  return (
    <div className="device-card">
      <div className="device-header">
        <strong>{device.guest}</strong>
        <StatusBadge status={device.mode} />
      </div>

      <div className="mode-bar">
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            className={device.mode === option.value ? 'mode-btn active' : 'mode-btn'}
            onClick={() => void handleModeChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <GuestInboxList
        inbox={device.inbox}
        onSelectCode={onSelectCode}
        onRefresh={onRefresh}
      />
    </div>
  );
}
