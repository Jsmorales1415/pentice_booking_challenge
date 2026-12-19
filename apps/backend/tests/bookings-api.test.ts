import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackendRuntime, type BackendRuntime } from '../src/api/index.js';
import { MemoryBookingStore } from '../src/storage/index.js';

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Core Booking API & Swagger routes', () => {
  let runtime: BackendRuntime | undefined;

  afterEach(async () => {
    if (runtime) {
      await runtime.shutdown();
      runtime = undefined;
    }
  });

  it('POST /bookings returns 202 without leaking confirmationCode, delivers out-of-band, and GET /:code resolves case-insensitively', async () => {
    runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 10, retryBaseDelayMs: 50 },
      new MemoryBookingStore()
    );
    await runtime.init();

    const postRes = await request(runtime.app)
      .post('/bookings')
      .send({
        reservationId: 'R123',
        guest: 'ana@example.com',
        hotel: 'Pentice Grand',
        nights: 3,
      })
      .expect(202);

    expect(postRes.body).toMatchObject({
      reservationId: 'R123',
      guest: 'ana@example.com',
      idempotentReplay: false,
    });
    expect(postRes.body.deliveryId).toMatch(/^del_/);
    // Strict spec check: confirmationCode MUST NOT be in POST response
    expect(postRes.body).not.toHaveProperty('confirmationCode');
    expect(JSON.stringify(postRes.body)).not.toContain('confirmationCode');

    // Wait for out-of-band delivery to reach simulated guest inbox
    await waitFor(async () => {
      const device = runtime!.simulator.getDevice('ana@example.com');
      return Boolean(device && device.inbox.length === 1 && device.inbox[0].ackedAt);
    });

    const deliveredItem = runtime.simulator.getDevice('ana@example.com')!.inbox[0];
    expect(deliveredItem.confirmationCode).toMatch(/^[a-z0-9]{5}$/);
    expect(deliveredItem.reservationId).toBe('R123');

    // Resolve using UPPERCASE code to verify case-insensitive lookup & preserved booking details
    const upperCode = deliveredItem.confirmationCode.toUpperCase();
    const getRes = await request(runtime.app).get(`/${upperCode}`).expect(200);

    expect(getRes.body).toMatchObject({
      confirmationCode: deliveredItem.confirmationCode,
      reservationId: 'R123',
      guest: 'ana@example.com',
      hotel: 'Pentice Grand',
      nights: 3,
    });
  });

  it('handles duplicate POST /bookings idempotently (200) and rejects mismatched guest with 409', async () => {
    runtime = createBackendRuntime(
      { defaultGuestLatencyMs: 10 },
      new MemoryBookingStore()
    );
    await runtime.init();

    const first = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R500', guest: 'ana@example.com' })
      .expect(202);

    await waitFor(async () => {
      const delivery = await runtime!.store.getDeliveryById(first.body.deliveryId);
      return delivery?.status === 'DELIVERED';
    });

    const replay = await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R500', guest: 'ana@example.com' })
      .expect(200);

    expect(replay.body.deliveryId).toBe(first.body.deliveryId);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body).not.toHaveProperty('confirmationCode');

    // Guest still received exactly 1 confirmation
    const device = runtime.simulator.getDevice('ana@example.com');
    expect(device?.inbox).toHaveLength(1);

    // Same reservationId with a different guest -> 409 Conflict
    await request(runtime.app)
      .post('/bookings')
      .send({ reservationId: 'R500', guest: 'other@example.com' })
      .expect(409);
  });

  it('validates payloads, malformed codes, unknown codes, and avoids route collisions', async () => {
    runtime = createBackendRuntime({}, new MemoryBookingStore());
    await runtime.init();

    await request(runtime.app).post('/bookings').send({ reservationId: '' }).expect(400);
    await request(runtime.app).get('/abc').expect(400);
    await request(runtime.app).get('/zzzzz').expect(404);

    // Ensure utility & Swagger routes are not shadowed by GET /:code
    const healthRes = await request(runtime.app).get('/health').expect(200);
    expect(healthRes.body.status).toBe('ok');

    const swaggerJson = await request(runtime.app).get('/docs/openapi.json').expect(200);
    expect(swaggerJson.body.openapi).toBe('3.0.3');
    expect(swaggerJson.body.paths).toHaveProperty('/bookings');
    expect(swaggerJson.body.paths).toHaveProperty('/{code}');
  });
});
