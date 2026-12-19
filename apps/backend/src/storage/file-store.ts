import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MemoryBookingStore, type MemoryStoreOptions } from './memory-store.js';
import type { PersistedSnapshot } from './store.interface.js';

export interface FileStoreOptions extends MemoryStoreOptions {
  filePath: string;
}

/**
 * Asynchronous file-backed store (no database).
 * Writes are serialized by AsyncMutex and committed atomically via temp file + rename
 * to prevent partial writes or JSON corruption across concurrent requests or crashes.
 */
export class FileBookingStore extends MemoryBookingStore {
  private readonly filePath: string;

  constructor(options: FileStoreOptions) {
    super(options);
    this.filePath = options.filePath;
  }

  override async init(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      await this.simulateLatency();
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });

      try {
        const raw = await fs.readFile(this.filePath, 'utf-8');
        if (raw.trim().length > 0) {
          const snapshot = JSON.parse(raw) as PersistedSnapshot;
          this.loadSnapshot(snapshot);
        }
      } catch (error) {
        const nodeErr = error as NodeJS.ErrnoException;
        if (nodeErr.code !== 'ENOENT') {
          throw error;
        }
      }
    });
  }

  protected override async persistLocked(): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });

    const payload = JSON.stringify(this.buildSnapshot(), null, 2);
    const tempFile = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;

    await fs.writeFile(tempFile, payload, 'utf-8');
    await fs.rename(tempFile, this.filePath);
  }
}
