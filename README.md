# Booking Confirmation Delivery (Pentice Code Challenge)

A TypeScript npm-workspaces monorepo implementing a reliable, out-of-band booking confirmation delivery service with unique 5-character alphanumeric codes, asynchronous file-backed persistence (no database), Swagger UI, and a lightweight Vite frontend console.

## Monorepo Structure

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

## Quick Start

Requires Node.js `>= 20`.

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

## Running Tests & Builds

```bash
# Run unit, API contract, concurrency, and chaos/reliability tests
npm test

# Typecheck all workspaces
npm run typecheck

# Production build for all workspaces
npm run build
```

## Core Endpoints

| Method & Path | Purpose |
| --- | --- |
| `POST /bookings` | Validates `{ reservationId, guest }`, allocates a unique 5-char lowercase alphanumeric code (`a-z0-9`), persists asynchronously, and enqueues out-of-band delivery. Returns `202 Accepted` **without** `confirmationCode`. Idempotent by `reservationId` (`200 OK` on exact replay, `409 Conflict` if guest differs). |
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

## Key Engineering Decisions

1. **Out-of-Band Delivery & Exactly-Once Guarantee**:
   - `POST /bookings` strictly omits `confirmationCode`.
   - Reliable delivery combines **at-least-once server retries** (exponential backoff with jitter, single-flight execution, indefinite capped retries until ACKed) with an **idempotent guest receiver** (deduplicating by `deliveryId`). If an ACK is lost in transit (`DROP_NEXT_ACK`), the retry is silently deduplicated on the guest device and re-ACKed so the guest never sees the same confirmation twice.
2. **No Database, Truly Async & Crash-Safe Persistence**:
   - `FileBookingStore` implements an all-async `BookingStore` interface backed by `apps/backend/data/store.json`.
   - Critical read-modify-write paths are serialized via an in-process `AsyncMutex`, and writes commit atomically (`writeFile(tmp)` -> `rename(tmp, target)`) to prevent TOCTOU code collisions or partial-write corruption.
   - On restart, any interrupted `IN_FLIGHT` or `PENDING` deliveries automatically resume without re-sending already-`DELIVERED` confirmations.
3. **Code Generation & Lookup**:
   - Uses `crypto.randomInt` over lowercase `a-z0-9` (`36^5 = 60,466,176` codes) with collision retry inside the mutex and case-insensitive normalization on `GET /:code`.
4. **Route Collision Safety**:
   - Utility/API routes (`/health`, `/docs`, `/bookings`, `/api/*`) are registered before root `GET /:code`, which validates against `/^[a-zA-Z0-9]{5}$/`.

## Configuration (Environment Variables)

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


---

## Architecture Overview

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

---
