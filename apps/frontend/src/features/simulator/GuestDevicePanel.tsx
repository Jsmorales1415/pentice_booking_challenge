import { useState, type FormEvent } from 'react';
import type {
  DeliveryChannelType,
  GuestDeviceMode,
  GuestDeviceState,
} from '@booking-challenge/shared';
import { updateGuestDeviceMode } from '../../api';
import { GuestDeviceCard } from './GuestDeviceCard';

interface GuestDevicePanelProps {
  devices: GuestDeviceState[];
  onSelectCode: (code: string) => void;
  onRefresh: () => void;
}

export function GuestDevicePanel({ devices, onSelectCode, onRefresh }: GuestDevicePanelProps) {
  const [channelInput, setChannelInput] = useState<DeliveryChannelType>('email');
  const [guestInput, setGuestInput] = useState('ana@example.com');
  const [modeInput, setModeInput] = useState<GuestDeviceMode>('OFFLINE');

  function handleChannelSwitch(next: DeliveryChannelType) {
    setChannelInput(next);
    if (next === 'sms' && guestInput.includes('@')) {
      setGuestInput('+15551234567');
    } else if (next === 'email' && !guestInput.includes('@')) {
      setGuestInput('ana@example.com');
    }
  }

  async function handleRegisterGuest(event: FormEvent) {
    event.preventDefault();
    if (!guestInput.trim()) return;
    await updateGuestDeviceMode(guestInput.trim(), modeInput, channelInput);
    onRefresh();
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>Simulated Guest Devices ({devices.length})</h2>
      </div>
      <p className="hint">
        Pre-configure an Email or SMS endpoint as <strong>Offline</strong>, <strong>Drop Next ACK</strong>, or <strong>Manual ACK</strong> before creating or redirecting a booking.
      </p>

      <form onSubmit={handleRegisterGuest} className="inline-form">
        <select
          value={channelInput}
          onChange={(e) => handleChannelSwitch(e.target.value as DeliveryChannelType)}
        >
          <option value="email">Email</option>
          <option value="sms">SMS</option>
        </select>
        <input
          value={guestInput}
          onChange={(e) => setGuestInput(e.target.value)}
          placeholder={channelInput === 'sms' ? '+15551234567' : 'ana@example.com'}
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
              key={`${device.channel}:${device.guest}`}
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
