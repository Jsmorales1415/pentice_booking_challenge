# Booking Confirmation Delivery (Pentice Code Challenge)

A TypeScript npm-workspaces monorepo implementing a reliable, out-of-band booking confirmation delivery service with unique 5-character alphanumeric codes, asynchronous file-backed persistence (no database), Swagger UI, and a lightweight Vite frontend console.

---

## HOW TO RUN

Requires **Node.js `>= 20`** and **npm**.

```bash
# 1. Install all workspace dependencies
npm install

# 2. Run both backend (:3000) and frontend (:5173) from one command
npm run dev
```

Or run the backend standalone (with Swagger UI):

```bash
npm run build:shared
npm run dev:backend
```

- **Backend API**: `http://localhost:3000`
- **Swagger UI**: `http://localhost:3000/docs`
- **Frontend Console**: `http://localhost:5173`

### Tests, Typechecking & Builds

```bash
# Run unit, API contract, concurrency, and chaos/reliability tests
npm test

# Typecheck all workspaces
npm run typecheck

# Production build for all workspaces
npm run build
```

### Quick 30-Second Verification Flow

You can verify the reliability flows either in the Vite console (`http://localhost:5173`) or directly in Swagger (`http://localhost:3000/docs`):

1. Set simulated guest `ana@example.com` to `OFFLINE` (`PUT /api/simulator/guests/ana@example.com` with `{"mode": "OFFLINE"}`).
2. Submit `POST /bookings` with `{"reservationId": "R123", "guest": "ana@example.com"}` and observe `202 Accepted` without `confirmationCode`.
3. Inspect `GET /api/deliveries` to watch `PENDING` backoff retries accumulate.
4. Switch `ana@example.com` back to `ONLINE` (`{"mode": "ONLINE"}`) — pending retries wake immediately, deliver to the guest inbox, and transition to `DELIVERED`.
5. Resolve the delivered 5-character code via `GET /:code` (case-insensitive).
6. Optional lost-ACK check: set a guest to `DROP_NEXT_ACK`, create a new booking, and observe attempt 1 reach the device while dropping the ACK — attempt 2 retries, the device suppresses the duplicate (`1 duplicate suppressed`, inbox count stays `1`), and re-sends the ACK.

---

## ASSUMPTIONS

Because the brief intentionally left several details open, I made the following decisions:

- **Simulated out-of-band channel**: Delivery goes through a pluggable `DeliveryChannel` interface backed by an in-process `GuestDeviceSimulator` (no external services). Simulated guest devices support `ONLINE`, `OFFLINE`, `DROP_NEXT_ACK`, and `MANUAL_ACK` (explicit ACK via `POST /api/deliveries/:deliveryId/ack`), with live updates streamed over SSE (`/api/events`).
- **Out-of-band & exactly-once guarantee (Lost-ACK problem)**: Over an unreliable channel, pure network-level exactly-once delivery is not possible if an ACK is lost after receipt — the server must retry. To ensure a guest never sees the same confirmation twice, I combined three layers:
  1. Idempotent `POST /bookings` keyed by `reservationId`.
  2. Server-side single-flight state machine (`PENDING -> IN_FLIGHT -> DELIVERED`) so two attempts never run concurrently and retries halt immediately upon ACK persistence.
  3. Idempotent guest receiver deduplicating by `deliveryId` — if a retry arrives after a lost ACK, the device silently suppresses the duplicate notification and re-emits the ACK.
- **Duplicate `POST /bookings` for the same `reservationId`**: Exact replay (same `reservationId` and `guest`) returns `200 OK` idempotently with the existing delivery without minting a second code or re-notifying the guest. Re-using a `reservationId` with a different `guest` returns `409 Conflict`.
- **Confirmation code charset & lookup**: 5-character lowercase alphanumeric (`a-z0-9`, `36^5 = 60,466,176` combinations) generated with `crypto.randomInt` to match the `a2b34` example. `GET /:code` normalizes case-insensitively (`A2B34` -> `a2b34`).
- **`POST /bookings` response & payload**: Returns `202 Accepted` and strictly omits `confirmationCode`. `reservationId` and `guest` are required; any extra booking metadata fields (e.g., `hotel`, `nights`) are preserved and returned on `GET /:code`.
- **Indefinite retries vs. dead-lettering**: To honor *"keep trying until it gets through and is acknowledged"*, retries never permanently drop a delivery. They use exponential backoff with ±20% jitter (`1s` up to a `15s` cap), flag `stalled: true` after 5 failed attempts for observability, and wake up immediately when a guest transitions back to `ONLINE`.
- **No database — async & crash-safe persistence**: All reads and writes go through an async `BookingStore` interface backed by `apps/backend/data/store.json`. Critical read-modify-write paths are serialized via a FIFO `AsyncMutex`, writes commit atomically via temp file + `fs.rename`, and pending or interrupted `IN_FLIGHT` deliveries automatically resume on server restart without re-sending already-`DELIVERED` confirmations.
- **Route collision safety**: Utility and API routes (`/health`, `/docs`, `/bookings`, `/api/*`, `/favicon.ico`) are registered before root `GET /:code`, which validates against `/^[a-zA-Z0-9]{5}$/`.

---

## NOT BUILT

Intentionally left out to keep the solution focused and within the time-box:

- **Real external providers**: No SMTP, SMS (Twilio), or push (FCM/APNs) integrations — kept synthetic behind `DeliveryChannel`.
- **Database or distributed queue**: No PostgreSQL, Redis/BullMQ, or SQS (per the no-database constraint). Horizontal scaling across multiple nodes would require replacing the single-node file store and in-memory timers with a shared transactional outbox and distributed worker leases.
- **Authentication, authorization & rate limiting**: In production, `GET /:code` would require rate limiting to prevent brute-forcing 5-character codes, and observability/simulator routes would be protected or disabled outside development.
- **Code TTL / expiration & booking cancellations**: Codes remain valid indefinitely and booking cancellations/updates are not modeled.
- **Persistent simulated guest inbox state**: Server bookings and outbox deliveries persist to disk across restarts, while simulated guest inboxes stay in memory (modeling external client devices).
- **External alerting / DLQ management**: Stalled deliveries are flagged and broadcast over SSE, but not wired to external alerting tools or a separate DLQ store.
- **Heavy frontend or frontend E2E tests**: Kept the Vite app as a minimal single-screen demo/debugging console with plain CSS and no frontend test suite so effort stayed focused on backend correctness and tests.

---

## AI LOG

- **Tools used**: Google Antigravity (agentic IDE) with Gemini - Neon 4.
- **How it was used**:
  - Started in planning mode to review the brief and align on key trade-offs before writing code (lost-ACK deduplication, TOCTOU code uniqueness under async persistence, idempotency rules, code charset, HTTP status codes, and root `/:code` route collision handling).
  - Used AI to scaffold the npm workspaces monorepo (`packages/shared`, `apps/backend`, `apps/frontend`), Express routes, OpenAPI/Swagger spec, async file store, delivery worker, simulated guest device, Vitest/Supertest suite, and Vite console.
  - Ran a final review pass against the brief that caught and resolved three edge cases: preserving extra passthrough booking metadata on `GET /:code`, waking up a delivery immediately if a guest comes `ONLINE` mid-attempt, and guarding against duplicate `delivery.delivered` events on racing ACKs.
- **Ownership**: I made all architectural and scope decisions, reviewed every module, verified the running services and test suite locally, and own all code in the repository.

---

## TIME SPENT

**Total: ~1.5 hours**

- **~20 min** — Reading the brief, defining assumptions, and designing the architecture and failure modes.
- **~45 min** — Implementing the monorepo, backend delivery engine, async file persistence, Swagger docs, and lightweight Vite console.
- **~15 min** — Writing and running automated tests (unit, contract, concurrency, and failure/recovery scenarios) and tightening edge cases.
- **~10 min** — Running the apps locally and wrapping up documentation.

---

## Reference & Architecture

### Monorepo Structure

```text
.
├── package.json              # Root npm workspaces & single-place scripts
├── tsconfig.base.json        # Shared TypeScript configuration
├── packages/
│   └── shared/               # @booking-challenge/shared (types, Zod schemas, constants)
└── apps/
    ├── backend/              # @booking-challenge/backend (Express + Swagger + Delivery Worker + Async File Store)
    └── frontend/             # @booking-challenge/frontend (Vite + React + TypeScript console)
```

### Core Endpoints

| Method & Path | Purpose |
| --- | --- |
| `POST /bookings` | Validates `{ reservationId, guest }` (+ optional metadata), allocates a unique 5-char lowercase alphanumeric code (`a-z0-9`), persists asynchronously, and enqueues out-of-band delivery. Returns `202 Accepted` **without** `confirmationCode`. Idempotent by `reservationId` (`200 OK` on exact replay, `409 Conflict` if guest differs). |
| `GET /:code` | Case-insensitive lookup (`A2B34` -> `a2b34`) returning the persisted booking JSON, or `404` if unknown. |

### Observability & Simulator Endpoints (Testable via Swagger `/docs`)

| Method & Path | Purpose |
| --- | --- |
| `GET /docs` | Interactive OpenAPI 3.0 Swagger UI |
| `GET /health` | Service health & delivery queue metrics |
| `GET /api/deliveries` | List all deliveries and per-attempt audit trails |
| `POST /api/deliveries/:deliveryId/ack` | Explicitly acknowledge a delivery (used in `MANUAL_ACK` mode; idempotent) |
| `POST /api/deliveries/:deliveryId/retry` | Trigger an immediate retry for a pending delivery |
| `GET /api/simulator/guests` | Inspect simulated guest devices and their received inboxes |
| `PUT /api/simulator/guests/:guest` | Set guest device mode: `ONLINE`, `OFFLINE`, `DROP_NEXT_ACK`, or `MANUAL_ACK` |
| `GET /api/events` | Server-Sent Events (SSE) stream of live delivery & simulator activity |

### Configuration (Environment Variables)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Backend HTTP port |
| `DATA_FILE_PATH` | `apps/backend/data/store.json` | Async JSON persistence file |
| `STORAGE_LATENCY_MS` | `0` | Optional simulated async storage delay (ms) |
| `RETRY_BASE_DELAY_MS` | `1000` | Initial backoff delay (ms) |
| `RETRY_MAX_DELAY_MS` | `15000` | Maximum capped backoff delay (ms) |
| `RETRY_JITTER_RATIO` | `0.2` | Symmetric jitter ratio (`0.2` = ±20%) |
| `STALLED_AFTER_ATTEMPTS` | `5` | Attempt count that flags `stalled: true` (retries continue) |
| `DELIVERY_TIMEOUT_MS` | `2500` | Per-attempt delivery timeout (ms) |
| `DEFAULT_GUEST_LATENCY_MS` | `120` | Default simulated guest device latency (ms) |

### Architecture Overview

```mermaid
flowchart TD
    Client["Caller / Swagger / Vite UI"] -->|"POST /bookings and GET /:code"| API["Express API - port 3000"]
    API -->|"Atomic Async Read/Write"| Store[("Async File Store - data/store.json")]
    API -->|"Enqueue Outbox"| Worker["Delivery Worker - Backoff and Single-Flight"]
    Worker -->|"Read and Update State"| Store
    Worker -->|"Push Confirmation"| Channel["Simulated Guest Channel"]
    Channel -->|"Deliver and Deduplicate"| Device["Simulated Guest Device - Online / Offline / Drop-ACK / Manual"]
    Device -->|"ACK deliveryId"| Worker
    Worker -->|"Live Events SSE"| UI["Vite Frontend - port 5173"]
```

### Reliable Delivery & Exactly-Once Sequence (Lost-ACK Scenario)

```mermaid
sequenceDiagram
    participant C as Caller
    participant B as Backend API + Outbox
    participant W as Delivery Worker
    participant D as Simulated Guest Device

    C->>B: POST /bookings (reservationId R123, guest ana@example.com)
    B->>B: Generate unique code a2b34 and persist async as PENDING
    B->>W: Enqueue deliveryId for out-of-band delivery
    B-->>C: 202 Accepted (deliveryId, status PENDING - no confirmationCode)

    W->>D: Attempt 1 - Deliver deliveryId, code a2b34, reservation R123
    D->>D: New deliveryId - store and display in inbox (count = 1)
    D--xW: ACK lost in transit (simulated network drop)

    Note over W: Wait exponential backoff with jitter, then retry
    W->>D: Attempt 2 - Deliver deliveryId, code a2b34, reservation R123
    D->>D: Duplicate deliveryId detected - suppress notification (count stays 1)
    D-->>W: Re-send ACK for deliveryId
    W->>B: Persist status DELIVERED and stop retries

    C->>B: GET /a2b34
    B-->>C: 200 OK (confirmationCode a2b34, reservationId R123, guest ana@example.com)
```
