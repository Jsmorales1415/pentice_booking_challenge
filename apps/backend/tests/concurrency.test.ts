import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackendRuntime, type BackendRuntime } from '../src/api/index.js';
import { FileBookingStore } from '../src/storage/index.js';

describe('Concurrency & atomic async file persistence', () => {
  let runtime: BackendRuntime | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    if (runtime) {
      await runtime.shutdown();
      runtime = undefined;
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('handles 50 concurrent POST /bookings with async storage latency without duplicate codes or file corruption', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'booking-concurrency-'));
    const dataFilePath = path.join(tempDir, 'store.json');

    const store = new FileBookingStore({
      filePath: dataFilePath,
      latencyMs: 3,
    });

    runtime = createBackendRuntime(
      { dataFilePath, defaultGuestLatencyMs: 5, retryBaseDelayMs: 40 },
      store
    );
    await runtime.init();

    const total = 50;
    const responses = await Promise.all(
      Array.from({ length: total }, (_, idx) =>
        request(runtime!.app)
          .post('/bookings')
          .send({
            reservationId: `CONC-${idx + 1}`,
            guest: `guest${idx + 1}@example.com`,
          })
      )
    );

    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).not.toHaveProperty('confirmationCode');
    }

    const bookings = await runtime.store.listBookings();
    expect(bookings).toHaveLength(total);

    const uniqueCodes = new Set(bookings.map((b) => b.confirmationCode));
    expect(uniqueCodes.size).toBe(total);

    // Verify persisted JSON file on disk is intact and parseable
    const rawDisk = await fs.readFile(dataFilePath, 'utf-8');
    const parsed = JSON.parse(rawDisk) as { bookings: unknown[]; deliveries: unknown[] };
    expect(parsed.bookings).toHaveLength(total);
    expect(parsed.deliveries).toHaveLength(total);

    // Spot-check resolution via GET /:code
    const sample = bookings[0];
    const lookup = await request(runtime.app).get(`/${sample.confirmationCode}`).expect(200);
    expect(lookup.body.reservationId).toBe(sample.reservationId);
  });
});
