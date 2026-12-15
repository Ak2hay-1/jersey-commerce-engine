import type { Readable } from 'node:stream';

export interface StoredObject {
  url: string;
  storageKey: string;
}

export interface PutObjectInput {
  tenantId: string;
  key: string;
  body: Buffer;
  contentType: string;
}

export interface StoredObjectStream {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
}

export abstract class ObjectStorage {
  abstract put(input: PutObjectInput): Promise<StoredObject>;
  abstract delete(storageKey: string): Promise<void>;
  /** Returns null when the key is invalid or the object does not exist. */
  abstract get(storageKey: string): Promise<StoredObjectStream | null>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
