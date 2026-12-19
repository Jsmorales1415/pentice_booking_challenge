# Implementation Plan: Booking Confirmation Delivery (Pentice Code Challenge)

## Goal Description

Build a clean, production-minded, well-tested monorepo solution for the **Pentice Booking Confirmation Delivery** code challenge that fulfills every specification requirement accurately—prioritizing backend correctness, concurrency safety, reliable out-of-band delivery, and clear architectural defensibility for the post-challenge walkthrough:

- **`POST /bookings`**: Accepts booking data (e.g. `reservationId`, `guest`), generates a unique 5-character alphanumeric confirmation code, persists it asynchronously without a database, and triggers out-of-band delivery (**never** returning the confirmation code in the `POST` response).
- **Out-of-Band Delivery & Acknowledgement**: Delivers confirmations over a simulated guest channel, retries reliably with exponential backoff when the guest's device is offline/unreachable or an ACK is lost, and guarantees a guest **never receives the same confirmation twice**.
- **`GET /:code`**: Resolves a 5-character confirmation code to its booking details JSON.
- **Swagger UI (`/docs`)**: Interactive OpenAPI 3.0 documentation for testing the entire backend (core endpoints + device simulator + delivery inspection) standalone.
- **Lightweight Vite Frontend**: Compact "Delivery Console & Simulated Guest Device" UI to visually demonstrate booking creation, offline/online toggling, lost-ACK deduplication, retry timelines, and code lookup.
- **Single-Command Monorepo**: One Git repository using **npm workspaces**, runnable and testable from the repository root.

---

## Architecture Overview

```mermaid
flowchart LR
    Client["Caller / Swagger / Vite UI"] -->|"POST /bookings<br/>GET /:code"| API["Express API (:3000)"]
    API -->|"Atomic Async R/W"| Store[("Async File Store<br/>data/store.json")]
    API -->|"Enqueue Outbox"| Worker["Delivery Worker<br/>(Backoff + Single-Flight)"]
    Worker -->|"Read/Update State"| Store
    Worker -->|"Push Confirmation"| Channel["Simulated Guest Channel<br/>(Network Fault Injector)"]
    Channel -->|"Deliver + Dedupe"| Device["Simulated Guest Device<br/>(Online / Offline / Drop-ACK / Manual)"]
    Device -->|"ACK (deliveryId)"| Worker
    Worker -->|"Live Events (SSE)"| UI["Vite Frontend (:5173)"]
```

### Reliable Delivery & Exactly-Once Sequence (Lost-ACK Scenario)

```mermaid
sequenceDiagram
    participant C as Caller
    participant B as Backend API + Outbox
    participant W as Delivery Worker
    participant D as Simulated Guest Device

    C->>B: POST /bookings {reservationId: "R123", guest: "ana@example.com"}
    B->>B: Generate unique code "a2b34" & persist async (PENDING)
    B-->>C: 202 Accepted {deliveryId, reservationId, status: "PENDING"} (NO code!)

    W->>D: Attempt #1: Deliver {deliveryId, confirmationCode: "a2b34", reservationId: "R123"}
    D->>D: First time seeing deliveryId -> Display/Store in Inbox (count = 1)
    D--xW: ACK lost in transit (simulated network drop)

    Note over W: Wait backoff + jitter, retry
    W->>D: Attempt #2: Deliver {deliveryId, confirmationCode: "a2b34", reservationId: "R123"}
    D->>D: Duplicate deliveryId detected! Suppress UI notification (count stays 1)
    D-->>W: Re-send ACK {deliveryId}
    W->>B: Persist state = DELIVERED (stop retries)

    C->>B: GET /a2b34
    B-->>C: 200 OK {confirmationCode: "a2b34", reservationId: "R123", guest: "ana@example.com", ...}
```

---

## Recommended Additional Features (High Signal, Low Overhead)

The challenge notes: *"Extras are a plus. If you finish the core in under 4 hours, anything nice-to-have you add, an extra feature or a non-functional requirement, earns extra points."* Below are targeted additions that reinforce the core problem without over-engineering:

### Tier 1 — High-Impact Reliability Extras (Recommended to Include)
1. **Idempotent Booking Creation (`reservationId` deduplication)**: If `POST /bookings` is called twice with the same `reservationId`, return the existing booking/delivery status instead of minting a second confirmation code or double-notifying the guest.
2. **Crash-Safe Async File Persistence + Startup Recovery**: Back the async repository with a local JSON file using **serialized writes + atomic temp-file rename** (`store.json.tmp` -> `store.json`). If the server restarts while a guest is offline, pending deliveries automatically resume on startup and already-ACKed deliveries are never re-sent.
3. **Fault Injection in the Guest Device Simulator**: Per-guest network/device modes controllable from **both** Swagger and the Vite UI:
   - `ONLINE` (auto-ACKs after realistic simulated latency)
   - `OFFLINE` (rejects/times out, triggering backoff retries)
   - `DROP_NEXT_ACK` (device receives & stores the confirmation, drops the ACK -> proves client-side deduplication on the next retry!)
   - `MANUAL_ACK` (device receives push and waits for explicit manual ACK via UI button or Swagger `POST /api/deliveries/:id/ack`)
4. **Delivery Attempt Audit Trail + Real-Time SSE Stream**: Record every delivery attempt (`attemptNumber`, `timestamp`, `outcome`, `error`, `latencyMs`, `nextRetryAt`) and stream events via `GET /api/events` so the Vite UI updates live without polling.
5. **Interactive Swagger / OpenAPI 3.0 Docs (`/docs`)**: Pre-loaded with the PDF's exact example (`R123`, `ana@example.com`) and organized into clear tags (`Core Booking API`, `Delivery Observability`, `Guest Device Simulator`, `System`).
6. **Concurrency & Chaos Automated Test Suite**: Automated tests specifically proving:
   - Concurrent `POST /bookings` bursts produce zero duplicate codes and zero file corruption.
   - `POST /bookings` response strictly omits `confirmationCode`.
   - Offline -> Online eventual delivery.
   - Lost-ACK -> Retry -> Guest receives confirmation **exactly once**.
   - Restart durability from disk.

### Tier 2 — Lightweight Polish Extras (Optional, Quick Wins)
7. **Manual "Retry Now" Trigger**: An endpoint (`POST /api/deliveries/:id/retry`) and UI button to immediately nudge a backed-off delivery (also auto-triggered when a simulated guest comes back `ONLINE`).
8. **Stalled Delivery Warning Indicator**: Since the spec says *"keep trying until it gets through and is acknowledged"*, we never permanently abandon a delivery; instead, after `N` failed attempts (e.g. 5), we flag `stalled: true` (useful for ops alerting) while continuing capped-interval retries.
9. **Graceful Shutdown & `/health` Endpoint**: Cleanly stops retry timers and drains in-flight async file writes on `SIGINT`/`SIGTERM`, plus a `/health` endpoint reporting pending/delivered counts.
10. **Clean Architecture & Walkthrough `README.md`**: Concise doc explaining trade-offs (Two Generals / at-least-once + idempotent receiver, TOCTOU code uniqueness, atomic file writes, backoff strategy) ready for the team walkthrough.

---

## User Review Required & Open Questions

Before writing any code, please confirm your preferences on these critical technical design points:

> [!IMPORTANT]
> ### 1. Guaranteeing "Never Receive the Same Confirmation Twice" (Lost-ACK Problem)
> Pure network-level exactly-once delivery is impossible over an unreliable channel (if an ACK is lost after the guest receives the message, the server *must* retry).
>
> **Proposed Design**: Combine three layers:
> - **Server-side booking idempotency** (keyed by `reservationId`).
> - **Server-side single-flight state machine** (`PENDING` -> `IN_FLIGHT` -> `DELIVERED`) so two attempts are never dispatched simultaneously and retries halt immediately upon ACK persistence.
> - **Guest-device-side idempotent receiver** (deduplicating by `deliveryId`): if a retry arrives after a lost ACK, the guest device suppresses duplicate display/delivery and simply re-emits the ACK.
>
> *Does this two-sided (at-least-once transport + idempotent receiver) strategy align with how you want to defend it in the walkthrough?*

> [!IMPORTANT]
> ### 2. Duplicate `POST /bookings` for the Same `reservationId`
> If the upstream system sends `{"reservationId": "R123", "guest": "ana@example.com"}` twice:
> - **Option A (Recommended)**: Return `200 OK` (idempotent) with the existing `deliveryId`/`status` and do **not** generate a new code or re-send confirmation. (Return `409 Conflict` only if the same `reservationId` is submitted with a *different* `guest`.)
> - **Option B**: Always return `409 Conflict` for an existing `reservationId`.
> - **Option C**: Allow multiple bookings/codes per `reservationId` unless an `Idempotency-Key` header is supplied.

> [!NOTE]
> ### 3. Confirmation Code Charset & Case Sensitivity
> The PDF example uses `a2b34` (lowercase letters + digits).
> - **Option A (Recommended)**: Generate lowercase alphanumeric (`a-z0-9`, `36^5 = 60.4M` codes) using `crypto.randomInt`, and normalize `GET /:code` case-insensitively (`A2B34` -> `a2b34`) for guest usability.
> - **Option B**: Mixed-case alphanumeric (`A-Za-z0-9`, `62^5 = 916M` codes), strictly case-sensitive.

> [!NOTE]
> ### 4. `POST /bookings` Response Shape & Status Code
> To strictly satisfy *"delivered out-of-band — not through the POST response"*:
> - Proposed status: **`202 Accepted`** (booking persisted, async delivery initiated).
> - Proposed body: `{ "reservationId": "R123", "guest": "ana@example.com", "deliveryId": "del_...", "status": "PENDING" }` (strictly omitting `confirmationCode`).
> - Confirm if you prefer `202 Accepted` or `201 Created`.

> [!NOTE]
> ### 5. Tech Stack & Scope Confirmation
> - **Monorepo Manager**: **npm workspaces** (zero extra tooling for evaluators; runs with `npm install && npm run dev`) — confirm vs `pnpm`?
> - **Language**: **TypeScript** across `packages/shared`, `apps/backend`, and `apps/frontend`?
> - **Frontend**: **Vite + React + TypeScript** (small, clean dashboard with minimal CSS — no heavy UI library bloat)?
> - **Extras Scope**: Include all **Tier 1 + Tier 2** items above, or would you like to drop/add anything?

---

## Proposed Changes

All packages use workspace package imports (`@booking-challenge/shared`), barrel files (`index.ts`) per module/feature, and small, focused modules/widgets.

### Monorepo Root

#### [NEW] `package.json`
Configures npm workspaces (`packages/*`, `apps/*`) and unified root scripts:
- `npm run dev` — Starts backend (`:3000`) and Vite frontend (`:5173`) concurrently via `concurrently`.
- `npm run dev:backend` — Runs only the Express backend + Swagger (`http://localhost:3000/docs`).
- `npm run dev:frontend` — Runs only the Vite frontend.
- `npm run build` — Builds `shared`, `backend`, and `frontend` in dependency order.
- `npm test` — Runs the full Vitest automated test suite.
- `npm run typecheck` — Runs TypeScript checks across all workspaces.

#### [NEW] `tsconfig.base.json`
Shared strict TypeScript compiler configuration inherited by all workspace packages.

#### [NEW] `.gitignore`
Ignores `node_modules`, `dist`, coverage, `.env`, and runtime `apps/backend/data/*.json` files.

#### [NEW] `README.md`
Documents quickstart (single command + Swagger-only instructions), architecture diagram, explicit assumptions & trade-offs (Lost-ACK, TOCTOU uniqueness, atomic async persistence, backoff), and API reference.

---

### Shared Package (`packages/shared`)

Package name: `@booking-challenge/shared`

#### [NEW] `packages/shared/package.json` & `tsconfig.json`
Exports shared types, Zod validation schemas, and constants so backend and frontend stay 100% type-safe without duplication.

#### [NEW] `packages/shared/src/models/` (`booking.ts`, `delivery.ts`, `simulator.ts`, `events.ts`, `index.ts`)
- `BookingRecord`: `{ confirmationCode, reservationId, guest, createdAt }`
- `DeliveryStatus`: `'PENDING' | 'IN_FLIGHT' | 'DELIVERED'`
- `DeliveryAttempt`: `{ attemptNumber, startedAt, finishedAt, outcome, error?, latencyMs }`
- `DeliveryRecord`: `{ deliveryId, reservationId, confirmationCode, guest, status, attempts, nextRetryAt, deliveredAt, stalled, createdAt, updatedAt }`
- `GuestDeviceMode`: `'ONLINE' | 'OFFLINE' | 'DROP_NEXT_ACK' | 'MANUAL_ACK'`
- `GuestInboxItem`: `{ deliveryId, confirmationCode, reservationId, receivedAt, ackedAt, duplicateAttemptsSuppressed }`
- `DeliveryEvent`: Discriminated union for SSE real-time updates (`booking.created`, `delivery.attempt.started`, `delivery.attempt.failed`, `delivery.delivered`, `device.duplicate_suppressed`, `device.state.changed`).

#### [NEW] `packages/shared/src/schemas/` (`booking.schema.ts`, `simulator.schema.ts`, `index.ts`)
Zod schemas for `POST /bookings`, `:code` param (`^[a-zA-Z0-9]{5}$`), and simulator state updates.

#### [NEW] `packages/shared/src/index.ts`
Barrel export for `@booking-challenge/shared`.

---

### Backend Service (`apps/backend`)

Package name: `@booking-challenge/backend` (Express + TypeScript + Swagger UI + Vitest)

#### [NEW] `apps/backend/package.json` & `tsconfig.json`
Dependencies: `express`, `cors`, `zod`, `swagger-ui-express`, `@booking-challenge/shared`.
Dev dependencies: `typescript`, `tsx`, `vitest`, `supertest`, `@types/*`.

#### [NEW] `apps/backend/src/config/` (`env.ts`, `index.ts`)
Typed runtime configuration with safe defaults:
- `PORT=3000`
- `DATA_FILE_PATH=./data/store.json`
- `STORAGE_LATENCY_MS=0` (configurable simulated async I/O latency)
- `RETRY_BASE_DELAY_MS=1000`
- `RETRY_MAX_DELAY_MS=15000`
- `RETRY_JITTER_RATIO=0.2`
- `STALLED_AFTER_ATTEMPTS=5`
- `DELIVERY_TIMEOUT_MS=2000`

#### [NEW] `apps/backend/src/domain/` (`code-generator.ts`, `errors.ts`, `index.ts`)
- `generateConfirmationCode()`: Cryptographically secure 5-character alphanumeric generator using `crypto.randomInt`.
- Typed domain errors (`ValidationError`, `NotFoundError`, `ConflictError`, `CodeExhaustionError`) mapped cleanly to HTTP status codes.

#### [NEW] `apps/backend/src/storage/` (`store.interface.ts`, `async-mutex.ts`, `file-store.ts`, `memory-store.ts`, `index.ts`)
- `BookingStore` interface: Every method returns a `Promise` (async read/write contract):
  - `createBookingWithDelivery(input)` — Executes inside an async mutex to **atomically** check `reservationId` idempotency, generate a unique 5-char code (retrying on collision), persist both `BookingRecord` and `DeliveryRecord`, and flush to disk. Eliminates TOCTOU race conditions!
  - `findBookingByCode(code)`
  - `findBookingByReservationId(reservationId)`
  - `getDeliveryById(deliveryId)` / `listDeliveries()`
  - `updateDelivery(deliveryId, updater)` — Atomic async read-modify-write.
- `FileBookingStore`: Implements `BookingStore` using Node `fs/promises`, loading state on startup and persisting via a serialized write queue + atomic `writeFile(tmp)` -> `rename(tmp, target)`.
- `MemoryBookingStore`: Implements `BookingStore` with optional async delay for ultra-fast deterministic unit tests.

#### [NEW] `apps/backend/src/delivery/` (`backoff.ts`, `channel.interface.ts`, `guest-device-simulator.ts`, `delivery-worker.ts`, `index.ts`)
- `computeBackoffDelayMs(attemptNumber, config)`: Exponential backoff with bounded jitter, capped at `RETRY_MAX_DELAY_MS`.
- `GuestDeviceSimulator` (implements `DeliveryChannel`):
  - Maintains per-guest device state (`ONLINE` by default, or `OFFLINE` / `DROP_NEXT_ACK` / `MANUAL_ACK`) and per-guest inbox.
  - **Idempotent receiver logic**: Tracks received `deliveryId`s in the guest's inbox. If the same `deliveryId` arrives again (e.g. after a lost ACK), increments `duplicateAttemptsSuppressed`, does **not** add a duplicate entry to the guest's inbox, and sends back ACK!
  - In `MANUAL_ACK` mode, stores the message as pending user acknowledgement until `acknowledge(deliveryId)` is triggered via UI or Swagger.
  - Emits a callback/event when a guest transitions to `ONLINE` so the worker can immediately wake up pending retries for that guest.
- `DeliveryWorker`:
  - Recovers all `PENDING` / interrupted `IN_FLIGHT` deliveries on startup (resets orphaned `IN_FLIGHT` back to `PENDING` on boot).
  - Enforces single-flight execution per `deliveryId` (tracked in an active `Set<string>` + persisted state).
  - Handles timeouts (`Promise.race` with `DELIVERY_TIMEOUT_MS`), logs each `DeliveryAttempt`, schedules the next timer on failure, marks `stalled: true` after threshold while continuing capped retries, and cancels all timers cleanly on `stop()`.

#### [NEW] `apps/backend/src/services/` (`event-bus.ts`, `booking-service.ts`, `index.ts`)
- `EventBus`: Typed EventEmitter powering the SSE stream (`/api/events`).
- `BookingService`: Orchestrates `BookingStore`, `DeliveryWorker`, and `EventBus`.

#### [NEW] `apps/backend/src/api/` (`swagger.ts`, `middleware/`, `routes/`, `app.ts`, `index.ts`)
Route registration order (carefully ordered so `GET /:code` never collides with utility/API routes):
1. `GET /health` — Health check & queue metrics
2. `GET /docs` & `GET /docs/openapi.json` — Swagger UI & raw OpenAPI 3.0 spec
3. `POST /bookings` — **Core spec endpoint** (creates booking + enqueues out-of-band delivery; never returns `confirmationCode`)
4. `GET /api/deliveries` — List deliveries & attempt audit trails
5. `GET /api/deliveries/:deliveryId` — Single delivery detail
6. `POST /api/deliveries/:deliveryId/ack` — Explicit ACK endpoint (for `MANUAL_ACK` mode or external webhook simulation)
7. `POST /api/deliveries/:deliveryId/retry` — Force immediate retry
8. `GET /api/simulator/guests` — List simulated guest devices & inboxes
9. `PUT /api/simulator/guests/:guest` — Set guest device mode (`ONLINE | OFFLINE | DROP_NEXT_ACK | MANUAL_ACK`) & latency
10. `GET /api/events` — Server-Sent Events stream for real-time updates
11. `GET /:code` — **Core spec endpoint** (validated against `/^[a-zA-Z0-9]{5}$/`; returns booking JSON or `404`)

#### [NEW] `apps/backend/src/index.ts`
Initializes store, starts `DeliveryWorker` (resuming persisted pending deliveries), starts Express on `:3000`, and registers `SIGINT`/`SIGTERM` graceful shutdown hooks.

---

### Frontend Application (`apps/frontend`)

Package name: `@booking-challenge/frontend` (Vite + React + TypeScript)

Focused, clean, single-screen operational console split into small feature folders (each with its own barrel `index.ts`):

#### [NEW] `apps/frontend/package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`
Configured with Vite dev proxy (`/bookings`, `/api`, `/health`, `/docs`, and 5-char code lookups forwarded cleanly to `http://localhost:3000` via `/api` + explicit proxy rules or `VITE_API_BASE_URL=http://localhost:3000` with CORS enabled on backend).

#### [NEW] `apps/frontend/src/api/` (`client.ts`, `use-delivery-events.ts`, `index.ts`)
Typed fetch wrapper + `EventSource` hook subscribing to `/api/events` to keep the UI live without polling.

#### [NEW] `apps/frontend/src/features/bookings/` (`BookingForm.tsx`, `CodeLookupCard.tsx`, `index.ts`)
- `BookingForm`: Submit `POST /bookings` (pre-filled quick-fill button for `R123` / `ana@example.com`, shows the exact `202` response proving `confirmationCode` is NOT returned).
- `CodeLookupCard`: Enter or click any delivered 5-char code to execute `GET /:code` and display the raw JSON response.

#### [NEW] `apps/frontend/src/features/deliveries/` (`DeliveryList.tsx`, `DeliveryAttemptTimeline.tsx`, `StatusBadge.tsx`, `index.ts`)
- Live table of all deliveries (`PENDING`, `IN_FLIGHT`, `DELIVERED`, stalled badge, retry count, next retry countdown, "Retry Now" action).
- Expandable attempt history timeline showing every attempt, error, latency, and timestamp.

#### [NEW] `apps/frontend/src/features/simulator/` (`GuestDevicePanel.tsx`, `GuestDeviceCard.tsx`, `GuestInboxList.tsx`, `index.ts`)
- Per-guest simulated phone cards:
  - Mode selector pills (`Online`, `Offline`, `Drop Next ACK`, `Manual ACK`).
  - Guest inbox displaying received confirmation codes (with a clear counter when duplicate deliveries were suppressed, plus an "Acknowledge" button in `Manual ACK` mode, and a "Verify via `GET /:code`" shortcut).

#### [NEW] `apps/frontend/src/App.tsx`, `main.tsx`, `styles.css`
Clean, minimal two-column layout: Left column for Booking Submission + Code Lookup + Delivery Outbox; Right column for Simulated Guest Devices + Live Event Stream, plus a direct link to Swagger (`/docs`).

---

## Verification Plan

### Automated Tests (`apps/backend/tests/`)
Run from the monorepo root via `npm test`:

1. **`code-generator.test.ts`**: Validates 5-char alphanumeric format, charset compliance, and uniqueness across large batches.
2. **`bookings-api.test.ts`** (via `supertest`):
   - `POST /bookings` returns `202` and **never** includes `confirmationCode` in body or headers.
   - `POST /bookings` rejects invalid payloads with `400`.
   - Duplicate `POST /bookings` with same `reservationId` is idempotent and does not mint a new code.
   - `GET /:code` returns exact booking JSON for valid codes and `404` for unknown/invalid codes.
   - Route collision check: `/health`, `/docs`, and `/api/deliveries` are never swallowed by `/:code`.
3. **`concurrency.test.ts`**:
   - Fires 50 concurrent `POST /bookings` requests against `FileBookingStore` (with artificial async latency enabled) -> asserts 50 unique 5-char codes, zero lost updates, and valid JSON persisted on disk.
4. **`delivery-reliability.test.ts`**:
   - **Offline -> Online Recovery**: Sets guest `OFFLINE`, submits booking, verifies retries accumulate while status stays `PENDING`, switches guest `ONLINE`, verifies delivery transitions to `DELIVERED` and guest inbox receives the exact code.
   - **Lost-ACK Exactly-Once**: Sets guest `DROP_NEXT_ACK`, submits booking, verifies Attempt #1 reaches device (ACK dropped), Attempt #2 retries and succeeds, and guest inbox has **exactly 1** confirmation (`duplicateAttemptsSuppressed === 1`).
   - **Manual ACK Flow**: Sets guest `MANUAL_ACK`, submits booking, verifies retries until explicit `POST /api/deliveries/:id/ack` succeeds.
   - **Crash / Restart Durability**: Persists booking while guest is `OFFLINE`, stops worker & re-instantiates `FileBookingStore` + `DeliveryWorker` from the same file path, switches guest `ONLINE`, verifies delivery completes without losing data or duplicating already-delivered bookings.

### Manual Verification
1. **Single-Command Boot**: Run `npm install && npm run dev` from repo root; confirm backend runs on `http://localhost:3000` and frontend on `http://localhost:5173`.
2. **Backend-Only Swagger Test (`http://localhost:3000/docs`)**:
   - Execute `PUT /api/simulator/guests/ana@example.com` -> `{"mode": "OFFLINE"}`.
   - Execute `POST /bookings` -> `{"reservationId": "R123", "guest": "ana@example.com"}`; confirm `202` response has no `confirmationCode`.
   - Execute `GET /api/deliveries` -> observe `PENDING` with incrementing failed attempts.
   - Execute `PUT /api/simulator/guests/ana@example.com` -> `{"mode": "ONLINE"}`.
   - Execute `GET /api/simulator/guests` -> retrieve delivered code (e.g. `a2b34`).
   - Execute `GET /a2b34` -> verify booking details JSON matches.
3. **Frontend Interactive Walkthrough (`http://localhost:5173`)**:
   - Toggle `ana@example.com` to `Drop Next ACK`, create booking `R124`, watch attempt #1 deliver and lose ACK, attempt #2 succeed with "1 duplicate suppressed", and click the received code to verify `GET /:code`.
