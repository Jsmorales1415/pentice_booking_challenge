export const CONFIRMATION_CODE_LENGTH = 5;
export const CONFIRMATION_CODE_CHARSET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const CONFIRMATION_CODE_REGEX = /^[a-zA-Z0-9]{5}$/;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const SMS_PHONE_REGEX = /^\+?[0-9][0-9\s\-()]{6,19}$/;

export type DeliveryChannelType = 'email' | 'sms';

export function inferChannelFromContact(guest: string): DeliveryChannelType {
  const trimmed = guest.trim();
  if (SMS_PHONE_REGEX.test(trimmed) && !trimmed.includes('@')) {
    return 'sms';
  }
  return 'email';
}

export function normalizeContactTarget(guest: string, channel: DeliveryChannelType): string {
  const trimmed = guest.trim();
  if (channel === 'email') {
    return trimmed.toLowerCase();
  }
  // Normalize whitespace in phone numbers while preserving leading '+' and digits
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  return hasPlus ? `+${digits}` : digits;
}

export function formatContactKey(channel: DeliveryChannelType, guest: string): string {
  return `${channel}:${normalizeContactTarget(guest, channel)}`;
}
