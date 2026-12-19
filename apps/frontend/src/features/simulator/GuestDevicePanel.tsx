import { useState, type FormEvent } from 'react';
import type { GuestDeviceMode, GuestDeviceState } from '@booking-challenge/shared';
import { updateGuestDeviceMode } from '../../api';
import { GuestDeviceCard } from './GuestDeviceCard';

interface GuestDevicePanelProps {
  devices: GuestDeviceState[];
  onSelectCode: (code: string) => void;
  onRefresh: () => void;
}

export function GuestDevicePanel({ devices, onSelectCode, onRefresh }: GuestDevicePanelProps) {
  const [guestInput, setGuestInput] = useState('ana@example.com');
  const [modeInput, setModeInput] = useState<GuestDeviceMode>('OFFLINE');

  async function handleRegisterGuest(event: FormEvent) {
    event.preventDefault();
    if (!guestInput.trim()) return;
    await updateGuestDeviceMode(guestInput.trim(), modeInput);
    onRefresh();
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>Simulated Guest Devices ({devices.length})</h2>
      </div>
      <p className="hint">
        Pre-configure a guest as <strong>Offline</strong> or <strong>Drop Next ACK</strong> before creating a booking to watch retries and deduplication live.
      </p>

      <form onSubmit={handleRegisterGuest} className="inline-form">
        <input
          value={guestInput}
          onChange={(e) => setGuestInput(e.target.value)}
          placeholder="ana@example.com"
          required
        />
        <select
          value={modeInput}
          onChange={(e) => setModeInput(e.target.value as GuestDeviceMode)}
        >
          <option value="OFFLINE">Offline</option>
          <option value="DROP_NEXT_ACK">Drop Next ACK</option>
          <option value="MANUAL_ACK">Manual ACK</option>
          <option value="ONLINE">Online</option>
        </select>
        <button type="submit" className="btn-secondary">
          Set Device
        </button>
      </form>

      <div className="device-stack">
        {devices.length === 0 ? (
          <p className="muted">No simulated guest devices yet. Add one above or submit a booking.</p>
        ) : (
          devices.map((device) => (
            <GuestDeviceCard
              key={device.guest}
              device={device}
              onSelectCode={onSelectCode}
              onRefresh={onRefresh}
            />
          ))
        )}
      </div>
    </section>
  );
}
