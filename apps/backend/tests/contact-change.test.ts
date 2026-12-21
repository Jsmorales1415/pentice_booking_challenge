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
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Change-1: SMS/Email channels & pre-ACK contact redirection', () => {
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

  it('delivers confirmations via SMS or Email and validates channel contact formats', async () => {
    const runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 5, retryBaseDelayMs: 40 },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    // Invalid SMS format -> 400
    await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-BAD-SMS', guest: 'not-a-phone', channel: 'sms' })
      .expect(400);

    // Invalid email format -> 400
    await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-BAD-EMAIL', guest: '+15551234567', channel: 'email' })
      .expect(400);

    // Explicit SMS booking
    const smsPost = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-SMS-1', guest: '+1 555-123-4567', channel: 'sms' })
      .expect(202);

    expect(smsPost.body).toMatchObject({
      reservationId: 'R-SMS-1',
      guest: '+15551234567',
      channel: 'sms',
      contactVersion: 1,
    });
    expect(smsPost.body).not.toHaveProperty('confirmationCode');

    // Inferred SMS booking (channel omitted)
    const inferredSms = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-SMS-2', guest: '+15557654321' })
      .expect(202);

    expect(inferredSms.body.channel).toBe('sms');

    await waitFor(async () => {
      const d1 = await runtime.store.getDeliveryById(smsPost.body.deliveryId);
      const d2 = await runtime.store.getDeliveryById(inferredSms.body.deliveryId);
      return d1?.status === 'DELIVERED' && d2?.status === 'DELIVERED';
    });

    const smsDevice = runtime.simulator.getDevice('+15551234567', 'sms');
    expect(smsDevice?.channel).toBe('sms');
    expect(smsDevice?.inbox).toHaveLength(1);
    expect(smsDevice?.inbox[0].channel).toBe('sms');

    const lookup = await request(runtime.app)
      .get(`/${smsDevice!.inbox[0].confirmationCode}`)
      .expect(200);
    expect(lookup.body).toMatchObject({
      reservationId: 'R-SMS-1',
      guest: '+15551234567',
      channel: 'sms',
      contactVersion: 1,
    });
  });

  it('redirects pre-ACK from OFFLINE email to SMS so ONLY the new contact receives the code', async () => {
    const runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 5, retryBaseDelayMs: 40, retryMaxDelayMs: 120, retryJitterRatio: 0 },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    await request(runtime.app)
      .put('/api/simulator/guests/old@example.com')
      .send({ mode: 'OFFLINE', channel: 'email', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-REDIRECT', guest: 'old@example.com', channel: 'email' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return Boolean(d && d.attempts.length >= 1 && d.status === 'PENDING');
    });

    // Guest changes contact to SMS before acknowledging
    const patchRes = await request(runtime.app)
      .patch('/bookings/R-REDIRECT/contact')
      .send({ guest: '+15559990001', channel: 'sms' })
      .expect(200);

    expect(patchRes.body).toMatchObject({
      reservationId: 'R-REDIRECT',
      guest: '+15559990001',
      channel: 'sms',
      contactVersion: 2,
      redirected: true,
    });
    expect(patchRes.body).not.toHaveProperty('confirmationCode');

    // Also bring old email back ONLINE — it MUST NOT receive the confirmation
    await request(runtime.app)
      .put('/api/simulator/guests/old@example.com')
      .send({ mode: 'ONLINE', channel: 'email', simulatedLatencyMs: 5 })
      .expect(200);

    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return d?.status === 'DELIVERED';
    });

    const oldDevice = runtime.simulator.getDevice('old@example.com', 'email');
    const newDevice = runtime.simulator.getDevice('+15559990001', 'sms');

    expect(oldDevice?.inbox).toHaveLength(0);
    expect(newDevice?.inbox).toHaveLength(1);
    expect(newDevice?.inbox[0].contactVersion).toBe(2);

    // GET /:code reflects updated contact + contactHistory
    const lookup = await request(runtime.app)
      .get(`/${newDevice!.inbox[0].confirmationCode}`)
      .expect(200);
    expect(lookup.body).toMatchObject({
      reservationId: 'R-REDIRECT',
      guest: '+15559990001',
      channel: 'sms',
      contactVersion: 2,
    });
    expect(lookup.body.contactHistory).toHaveLength(1);
    expect(lookup.body.contactHistory[0]).toMatchObject({
      guest: 'old@example.com',
      channel: 'email',
      contactVersion: 1,
    });

    // Upstream replay of original POST /bookings remains idempotent (200) and sends nothing
    const replay = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-REDIRECT', guest: 'old@example.com', channel: 'email' })
      .expect(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(runtime.simulator.getDevice('old@example.com', 'email')?.inbox).toHaveLength(0);
    expect(runtime.simulator.getDevice('+15559990001', 'sms')?.inbox).toHaveLength(1);
  });

  it('aborts an in-flight delivery to the old contact and delivers only to the new contact', async () => {
    const runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 5, retryBaseDelayMs: 40, retryJitterRatio: 0 },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    // Slow old email so we reliably intercept it mid-flight
    await request(runtime.app)
      .put('/api/simulator/guests/slow-old@example.com')
      .send({ mode: 'ONLINE', channel: 'email', simulatedLatencyMs: 300 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-INFLIGHT', guest: 'slow-old@example.com', channel: 'email' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    // Wait until attempt #1 is actively IN_FLIGHT
    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return d?.status === 'IN_FLIGHT';
    });

    // Redirect mid-flight to SMS
    await request(runtime.app)
      .patch('/bookings/R-INFLIGHT/contact')
      .send({ guest: '+15559990002', channel: 'sms' })
      .expect(200);

    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return d?.status === 'DELIVERED';
    });

    const finalDelivery = await runtime.store.getDeliveryById(deliveryId);
    expect(finalDelivery?.attempts.some((a) => a.outcome === 'CANCELLED')).toBe(true);
    expect(runtime.simulator.getDevice('slow-old@example.com', 'email')?.inbox).toHaveLength(0);
    expect(runtime.simulator.getDevice('+15559990002', 'sms')?.inbox).toHaveLength(1);
  });

  it('retracts un-ACKed old inbox item, fences stale contactVersion ACKs with 409, and completes on new contact', async () => {
    const runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 5, retryBaseDelayMs: 80, retryJitterRatio: 0 },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    await request(runtime.app)
      .put('/api/simulator/guests/manual-old@example.com')
      .send({ mode: 'MANUAL_ACK', channel: 'email', simulatedLatencyMs: 5 })
      .expect(200);

    await request(runtime.app)
      .put('/api/simulator/guests/+15559990003')
      .send({ mode: 'MANUAL_ACK', channel: 'sms', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-RETRACT', guest: 'manual-old@example.com', channel: 'email' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    // Wait until un-ACKed confirmation reaches old email inbox
    await waitFor(async () => {
      const old = runtime.simulator.getDevice('manual-old@example.com', 'email');
      return Boolean(old && old.inbox.length === 1);
    });

    // Redirect to SMS before acknowledgement
    await request(runtime.app)
      .patch('/bookings/R-RETRACT/contact')
      .send({ guest: '+15559990003', channel: 'sms' })
      .expect(200);

    // Old device inbox retracted
    const oldDevice = runtime.simulator.getDevice('manual-old@example.com', 'email')!;
    expect(oldDevice.inbox).toHaveLength(0);
    expect(oldDevice.retractedDeliveries).toHaveLength(1);

    // Wait until new SMS device receives confirmation
    await waitFor(async () => {
      const sms = runtime.simulator.getDevice('+15559990003', 'sms');
      return Boolean(sms && sms.inbox.length === 1);
    });

    // Stale ACK from v1 is rejected with 409 Conflict
    await request(runtime.app)
      .post(`/api/deliveries/${deliveryId}/ack`)
      .send({ contactVersion: 1 })
      .expect(409);

    // Current ACK from v2 succeeds
    const ackRes = await request(runtime.app)
      .post(`/api/deliveries/${deliveryId}/ack`)
      .send({ contactVersion: 2 })
      .expect(200);
    expect(ackRes.body.status).toBe('DELIVERED');

    // Changing contact AFTER acknowledgement is rejected with 409 Conflict
    await request(runtime.app)
      .patch('/bookings/R-RETRACT/contact')
      .send({ guest: 'late@example.com', channel: 'email' })
      .expect(409);
  });

  it('preserves exactly-once deduplication when the new contact drops its ACK', async () => {
    const runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 5, retryBaseDelayMs: 40, retryJitterRatio: 0 },
      new MemoryBookingStore()
    );
    runtimes.push(runtime);
    await runtime.init();

    await request(runtime.app)
      .put('/api/simulator/guests/down@example.com')
      .send({ mode: 'OFFLINE', channel: 'email', simulatedLatencyMs: 5 })
      .expect(200);

    await request(runtime.app)
      .put('/api/simulator/guests/+15559990004')
      .send({ mode: 'DROP_NEXT_ACK', channel: 'sms', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R-FLAKY-NEW', guest: 'down@example.com', channel: 'email' })
      .expect(202);

    const deliveryId = postRes.body.deliveryId as string;

    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return Boolean(d && d.attempts.length >= 1);
    });

    await request(runtime.app)
      .patch('/bookings/R-FLAKY-NEW/contact')
      .send({ guest: '+15559990004', channel: 'sms' })
      .expect(200);

    await waitFor(async () => {
      const d = await runtime.store.getDeliveryById(deliveryId);
      return d?.status === 'DELIVERED';
    });

    expect(runtime.simulator.getDevice('down@example.com', 'email')?.inbox).toHaveLength(0);
    const sms = runtime.simulator.getDevice('+15559990004', 'sms')!;
    expect(sms.inbox).toHaveLength(1);
    expect(sms.inbox[0].duplicateAttemptsSuppressed).toBe(1);
  });

  it('persists redirected contact across server restarts without reverting to old contact', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'booking-redirect-restart-'));
    tempDirs.push(dir);
    const dataFilePath = path.join(dir, 'store.json');

    const rt1 = createBackendRuntime(
      { dataFilePath, defaultGuestLatencyMs: 5, retryBaseDelayMs: 60, retryJitterRatio: 0 },
      new FileBookingStore({ filePath: dataFilePath })
    );
    runtimes.push(rt1);
    await rt1.init();

    await request(rt1.app)
      .put('/api/simulator/guests/before-crash@example.com')
      .send({ mode: 'OFFLINE', channel: 'email', simulatedLatencyMs: 5 })
      .expect(200);
    await request(rt1.app)
      .put('/api/simulator/guests/+15559990005')
      .send({ mode: 'OFFLINE', channel: 'sms', simulatedLatencyMs: 5 })
      .expect(200);

    const postRes = await request(rt1.app)
      .post('/bookings')
      .send({ reservationId: 'R-CRASH-RED', guest: 'before-crash@example.com', channel: 'email' })
      .expect(202);

    await request(rt1.app)
      .patch('/bookings/R-CRASH-RED/contact')
      .send({ guest: '+15559990005', channel: 'sms' })
      .expect(200);

    await rt1.shutdown();

    // Boot #2 from disk — both devices default ONLINE; only new SMS should receive the code
    const rt2 = createBackendRuntime(
      { dataFilePath, defaultGuestLatencyMs: 5, retryBaseDelayMs: 60, retryJitterRatio: 0 },
      new FileBookingStore({ filePath: dataFilePath })
    );
    runtimes.push(rt2);
    await rt2.init();

    await waitFor(async () => {
      const d = await rt2.store.getDeliveryById(postRes.body.deliveryId);
      return d?.status === 'DELIVERED';
    });

    expect(rt2.simulator.getDevice('before-crash@example.com', 'email')).toBeNull();
    expect(rt2.simulator.getDevice('+15559990005', 'sms')?.inbox).toHaveLength(1);
  });
});
