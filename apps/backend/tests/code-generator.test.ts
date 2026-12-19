import { describe, expect, it } from 'vitest';
import {
  CodeExhaustionError,
  generateConfirmationCode,
  normalizeConfirmationCode,
} from '../src/domain/index.js';
import { MemoryBookingStore } from '../src/storage/index.js';

describe('confirmation code generation & uniqueness', () => {
  it('generates 5-character lowercase alphanumeric codes', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const code = generateConfirmationCode();
      expect(code).toMatch(/^[a-z0-9]{5}$/);
      generated.add(code);
    }
    expect(generated.size).toBeGreaterThan(495);
  });

  it('normalizes mixed-case codes to lowercase', () => {
    expect(normalizeConfirmationCode(' A2b34 ')).toBe('a2b34');
  });

  it('retries automatically on code collision and guarantees uniqueness', async () => {
    const sequence = ['a2b34', 'a2b34', 'a2b34', 'z9x87'];
    let idx = 0;
    const store = new MemoryBookingStore({
      codeGenerator: () => sequence[idx++] ?? 'q1w2e',
    });
    await store.init();

    const first = await store.createBookingWithDelivery({
      reservationId: 'R1',
      guest: 'first@example.com',
    });
    const second = await store.createBookingWithDelivery({
      reservationId: 'R2',
      guest: 'second@example.com',
    });

    expect(first.booking.confirmationCode).toBe('a2b34');
    expect(second.booking.confirmationCode).toBe('z9x87');
    expect(first.booking.confirmationCode).not.toBe(second.booking.confirmationCode);
  });

  it('throws CodeExhaustionError if generator cannot produce an unused code', async () => {
    const store = new MemoryBookingStore({
      codeGenerator: () => 'dup01',
    });
    await store.init();

    await store.createBookingWithDelivery({
      reservationId: 'R1',
      guest: 'a@example.com',
    });

    await expect(
      store.createBookingWithDelivery({
        reservationId: 'R2',
        guest: 'b@example.com',
      })
    ).rejects.toBeInstanceOf(CodeExhaustionError);
  });
});
