import path from 'node:path';
import { Global, Module } from '@nestjs/common';
import { LocalObjectStorage } from './local-storage.service';
import { OBJECT_STORAGE, type ObjectStorage } from './storage.types';
import { MediaController } from './media.controller';
import { R2ObjectStorage, resolveR2MediaConfig } from './r2-storage.service';

export function defaultUploadRoot(): string {
  return process.env.MEDIA_LOCAL_ROOT?.trim() || path.join(process.cwd(), 'uploads');
}

export type StorageDriver = 'local' | 'r2';

/** Reads STORAGE_DRIVER ('local' default, 'r2'); throws on any other value. */
export function storageDriver(env: Record<string, string | undefined> = process.env): StorageDriver {
  const driver = (env.STORAGE_DRIVER ?? '').trim().toLowerCase() || 'local';
  if (driver !== 'local' && driver !== 'r2') {
    throw new Error(`Unsupported STORAGE_DRIVER "${driver}". Use "local" or "r2".`);
  }
  return driver;
}

export function createObjectStorage(
  local: LocalObjectStorage,
  env: Record<string, string | undefined> = process.env,
): ObjectStorage {
  if (storageDriver(env) === 'local') {
    return local;
  }
  const { config, missing } = resolveR2MediaConfig(env);
  if (!config) {
    throw new Error(`STORAGE_DRIVER=r2 requires these env vars: ${missing.join(', ')}.`);
  }
  return new R2ObjectStorage(config);
}

@Global()
@Module({
  controllers: [MediaController],
  providers: [
    {
      provide: LocalObjectStorage,
      useFactory: () => new LocalObjectStorage(defaultUploadRoot(), '/api/v1/media'),
    },
    {
      provide: OBJECT_STORAGE,
      useFactory: (local: LocalObjectStorage) => createObjectStorage(local),
      inject: [LocalObjectStorage],
    },
  ],
  exports: [OBJECT_STORAGE, LocalObjectStorage],
})
export class StorageModule {}
