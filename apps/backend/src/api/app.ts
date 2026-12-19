import cors from 'cors';
import express, { type Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { loadConfig, type AppConfig } from '../config/index.js';
import { DeliveryWorker, GuestDeviceSimulator } from '../delivery/index.js';
import { BookingService, EventBus } from '../services/index.js';
import { FileBookingStore, type BookingStore } from '../storage/index.js';
import { errorHandler, requestLogger } from './middleware/index.js';
import {
  createBookingCodeLookupRouter,
  createBookingPostRouter,
  createDeliveryRouter,
  createSimulatorRouter,
  createSystemRouter,
} from './routes/index.js';
import { buildOpenApiSpec } from './swagger.js';

export interface AppDependencies {
  config: AppConfig;
  store: BookingStore;
  eventBus: EventBus;
  simulator: GuestDeviceSimulator;
  deliveryWorker: DeliveryWorker;
  bookingService: BookingService;
}

export interface BackendRuntime extends AppDependencies {
  app: Express;
  init(): Promise<void>;
  shutdown(): Promise<void>;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use(requestLogger);

  const openApiSpec = buildOpenApiSpec(deps.config.port);
  app.get('/docs/openapi.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
    customSiteTitle: 'Pentice Booking Delivery — Swagger UI',
  }));

  // Utility, observability, and simulator routes MUST be registered before root GET /:code
  app.use(createSystemRouter(deps.store, deps.eventBus));
  app.use(createBookingPostRouter(deps.bookingService));
  app.use(createDeliveryRouter(deps.bookingService));
  app.use(createSimulatorRouter(deps.simulator));

  // Root GET /:code mounted last to avoid shadowing fixed routes
  app.use(createBookingCodeLookupRouter(deps.bookingService));

  app.use(errorHandler);
  return app;
}

export function createBackendRuntime(
  configOverrides: Partial<AppConfig> = {},
  customStore?: BookingStore
): BackendRuntime {
  const config = loadConfig(configOverrides);
  const store =
    customStore ??
    new FileBookingStore({
      filePath: config.dataFilePath,
      latencyMs: config.storageLatencyMs,
    });
  const eventBus = new EventBus();
  const simulator = new GuestDeviceSimulator(eventBus, config.defaultGuestLatencyMs);
  const deliveryWorker = new DeliveryWorker(store, simulator, eventBus, {
    baseDelayMs: config.retryBaseDelayMs,
    maxDelayMs: config.retryMaxDelayMs,
    jitterRatio: config.retryJitterRatio,
    stalledAfterAttempts: config.stalledAfterAttempts,
    deliveryTimeoutMs: config.deliveryTimeoutMs,
  });
  const bookingService = new BookingService(store, deliveryWorker, eventBus);

  const deps: AppDependencies = {
    config,
    store,
    eventBus,
    simulator,
    deliveryWorker,
    bookingService,
  };

  const app = createApp(deps);

  return {
    ...deps,
    app,
    async init() {
      await store.init();
      await deliveryWorker.start();
    },
    async shutdown() {
      await deliveryWorker.stop();
    },
  };
}
