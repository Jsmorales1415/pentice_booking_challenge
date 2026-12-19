import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackendRuntime, type BackendRuntime } from '../src/api/index.js';
import { FileBookingStore, MemoryBookingStore } from '../src/storage/index.js';

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Out-of-band delivery reliability & exactly-once semantics', () => {
  const runtimes: BackendRuntime[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      const rt = runtimes.pop();
      if (rt) await rt.shutdown();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('retries while guest device is OFFLINE and delivers once the device comes back ONLINE', async () => {
    const runtime = createBackendRuntime(
      {
        defaultGuestLatencyMs: 5,
        retryBaseDelayMs: 40,
        retryMaxDelayMs: 120,
        retryJitterRatio: 0,
      },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    // Put guest offline first
    await request(runtime.app)
      .put('/api/simulator/guests/offline-guest@example.com')
      .send({ mode: 'OFFLINE', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-OFFLINE', guest: 'offline-guest@example.com' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    // Wait for at least 2 failed attempts while offline
    await waitFor(async () => {
      const delivery = await runtime.store.getDeliveryById(deliveryId);
      return Boolean(delivery && delivery.attempts.length >= 2 && delivery.status === 'PENDING');
    });

    expect(runtime.simulator.getDevice('offline-guest@example.com')?.inbox).toHaveLength(0);

    // Bring guest back online -> immediate wakeup + ACK
    await request(runtime.app)
      .put('/api/simulator/guests/offline-guest@example.com')
      .send({ mode: 'ONLINE', simulatedLatencyMs: 5 })
      .expect(200);

    await waitFor(async () => {
      const delivery = await runtime.store.getDeliveryById(deliveryId);
      return delivery?.status === 'DELIVERED';
    });

    const finalDelivery = await runtime.store.getDeliveryById(deliveryId);
    expect(finalDelivery?.status).toBe('DELIVERED');
    expect(finalDelivery?.attempts.length).toBeGreaterThanOrEqual(3);

    const inbox = runtime.simulator.getDevice('offline-guest@example.com')!.inbox;
    expect(inbox).toHaveLength(1);
    expect(inbox[0].reservationId).toBe('R-OFFLINE');

    // Confirm GET /:code works with delivered code
    const lookup = await request(runtime.app).get(`/${inbox[0].confirmationCode}`).expect(200);
    expect(lookup.body.reservationId).toBe('R-OFFLINE');
  });

  it('guarantees guest never receives the same confirmation twice when an ACK is lost in transit', async () => {
    const runtime = createBackendRuntime(
      {
        defaultGuestLatencyMs: 5,
        retryBaseDelayMs: 40,
        retryMaxDelayMs: 120,
        retryJitterRatio: 0,
      },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    // Device will receive attempt #1, store confirmation, and drop the ACK
    await request(runtime.app)
      .put('/api/simulator/guests/flaky@example.com')
      .send({ mode: 'DROP_NEXT_ACK', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-LOST-ACK', guest: 'flaky@example.com' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    await waitFor(async () => {
      const delivery = await runtime.store.getDeliveryById(deliveryId);
      return delivery?.status === 'DELIVERED';
    });

    const delivery = await runtime.store.getDeliveryById(deliveryId);
    expect(delivery?.attempts).toHaveLength(2);
    expect(delivery?.attempts[0].outcome).toBe('TIMEOUT');
    expect(delivery?.attempts[1].outcome).toBe('ACKED');

    // Crucial invariant: guest inbox has EXACTLY ONE confirmation, with 1 duplicate suppressed
    const device = runtime.simulator.getDevice('flaky@example.com')!;
    expect(device.inbox).toHaveLength(1);
    expect(device.inbox[0].duplicateAttemptsSuppressed).toBe(1);
    expect(device.inbox[0].ackedAt).not.toBeNull();
  });

  it('supports MANUAL_ACK mode and idempotent explicit acknowledgement via API', async () => {
    const runtime = createBackendRuntime(
      {
        defaultGuestLatencyMs: 5,
        retryBaseDelayMs: 60,
        retryMaxDelayMs: 120,
        retryJitterRatio: 0,
      },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    await request(runtime.app)
      .put('/api/simulator/guests/manual@example.com')
      .send({ mode: 'MANUAL_ACK', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-MANUAL', guest: 'manual@example.com' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    await waitFor(async () => {
      const delivery = await runtime.store.getDeliveryById(deliveryId);
      return Boolean(delivery && delivery.attempts.length >= 1);
    });

    // Manually acknowledge via endpoint
    const ackRes = await request(runtime.app)
      .post(`/api/deliveries/${deliveryId}/ack`)
      .expect(200);
    expect(ackRes.body.status).toBe('DELIVERED');

    // Second ACK is safely idempotent
    const secondAck = await request(runtime.app)
      .post(`/api/deliveries/${deliveryId}/ack`)
      .expect(200);
    expect(secondAck.body.status).toBe('DELIVERED');
    expect(secondAck.body.attempts.length).toBe(ackRes.body.attempts.length);
  });

  it('survives server restart: resumes pending deliveries from disk without re-sending delivered ones', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'booking-restart-'));
    tempDirs.push(dir);
    const dataFilePath = path.join(dir, 'store.json');

    // --- Boot #1 ---
    const rt1 = createBackendRuntime(
      {
        dataFilePath,
        defaultGuestLatencyMs: 5,
        retryBaseDelayMs: 50,
        retryMaxDelayMs: 100,
        retryJitterRatio: 0,
      },
      new FileBookingStore({ filePath: dataFilePath })
    );
    runtimes.push(rt1);
    await rt1.init();

    // Booking 1: delivered before crash
    const deliveredPost = await request(rt1.app)
      .post('/bookings')
      .send({ reservationId: 'R-BEFORE-CRASH', guest: 'delivered@example.com' })
      .expect(202);

    await waitFor(async () => {
      const d = await rt1.store.getDeliveryById(deliveredPost.body.deliveryId);
      return d?.status === 'DELIVERED';
    });

    // Booking 2: guest is OFFLINE before crash
    await request(rt1.app)
      .put('/api/simulator/guests/pending@example.com')
      .send({ mode: 'OFFLINE', simulatedLatencyMs: 5 })
      .expect(200);

    const pendingPost = await request(rt1.app)
      .post('/bookings')
      .send({ reservationId: 'R-DURING-CRASH', guest: 'pending@example.com' })
      .expect(202);

    await waitFor(async () => {
      const d = await rt1.store.getDeliveryById(pendingPost.body.deliveryId);
      return Boolean(d && d.attempts.length >= 1 && d.status === 'PENDING');
    });

    // Simulate server shutdown
    await rt1.shutdown();

    // --- Boot #2 (fresh process reading the same dataFilePath) ---
    const rt2 = createBackendRuntime(
      {
        dataFilePath,
        defaultGuestLatencyMs: 5,
        retryBaseDelayMs: 50,
        retryMaxDelayMs: 100,
        retryJitterRatio: 0,
      },
      new FileBookingStore({ filePath: dataFilePath })
    );
    runtimes.push(rt2);
    await rt2.init();

    // On boot #2, default guest state is ONLINE, so R-DURING-CRASH recovers and completes
    await waitFor(async () => {
      const d = await rt2.store.getDeliveryById(pendingPost.body.deliveryId);
      return d?.status === 'DELIVERED';
    });

    // Already-delivered booking was NEVER re-sent on boot #2
    expect(rt2.simulator.getDevice('delivered@example.com')).toBeNull();
    // Pending booking was delivered exactly once after restart
    expect(rt2.simulator.getDevice('pending@example.com')?.inbox).toHaveLength(1);

    const code = rt2.simulator.getDevice('pending@example.com')!.inbox[0].confirmationCode;
    const lookup = await request(rt2.app).get(`/${code}`).expect(200);
    expect(lookup.body.reservationId).toBe('R-DURING-CRASH');
  });
});
