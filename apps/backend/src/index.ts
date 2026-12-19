import { createBackendRuntime } from './api/index.js';

async function bootstrap(): Promise<void> {
  const runtime = createBackendRuntime();
  await runtime.init();

  const server = runtime.app.listen(runtime.config.port, () => {
    console.log(`Booking Confirmation Delivery API listening on http://localhost:${runtime.config.port}`);
    console.log(`Swagger UI available at http://localhost:${runtime.config.port}/docs`);
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`\nReceived ${signal}. Draining pending delivery timers & storage writes...`);
    await runtime.shutdown();

    server.close(() => {
      console.log('HTTP server closed cleanly.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });
}

bootstrap().catch((error) => {
  console.error('Failed to start backend:', error);
  process.exit(1);
});
