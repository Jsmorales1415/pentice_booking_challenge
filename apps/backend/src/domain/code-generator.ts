import crypto from 'node:crypto';
import {
  CONFIRMATION_CODE_CHARSET,
  CONFIRMATION_CODE_LENGTH,
} from '@booking-challenge/shared';

/**
 * Generates a cryptographically random 5-character lowercase alphanumeric code (a-z, 0-9).
 * Keyspace: 36^5 = 60,466,176 unique codes.
 */
export function generateConfirmationCode(): string {
  let code = '';
  for (let i = 0; i < CONFIRMATION_CODE_LENGTH; i += 1) {
    const index = crypto.randomInt(0, CONFIRMATION_CODE_CHARSET.length);
    code += CONFIRMATION_CODE_CHARSET[index];
  }
  return code;
}

export function normalizeConfirmationCode(code: string): string {
  return code.trim().toLowerCase();
}
