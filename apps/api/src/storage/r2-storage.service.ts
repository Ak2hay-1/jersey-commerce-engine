import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import { ObjectStorage, type PutObjectInput, type StoredObject, type StoredObjectStream } from './storage.types';

export interface R2MediaConfig {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  prefix: string;
}

type Env = Record<string, string | undefined>;

/** Resolves R2 media config; `missing` lists env var names (never values) that must be set. */
export function resolveR2MediaConfig(env: Env): { config: R2MediaConfig | null; missing: string[] } {
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? '';
  const endpoint = env.R2_ENDPOINT?.trim() || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const bucket = env.R2_MEDIA_BUCKET?.trim() ?? '';
  const missing: string[] = [];
  if (!endpoint) missing.push('R2_ACCOUNT_ID (or R2_ENDPOINT)');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucket) missing.push('R2_MEDIA_BUCKET');
  if (missing.length > 0) {
    return { config: null, missing };
  }
  const trimmedPrefix = (env.R2_MEDIA_PREFIX ?? '').trim().replace(/^\/+|\/+$/g, '');
  return {
    config: { endpoint, accessKeyId, secretAccessKey, bucket, prefix: trimmedPrefix ? `${trimmedPrefix}/` : '' },
    missing,
  };
}

function normalizeKey(storageKey: string): string {
  const key = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!key || key.includes('..')) {
    throw new Error('Invalid storage key.');
  }
  return key;
}

function isNotFound(error: unknown): boolean {
  const err = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    err?.name === 'NoSuchKey' ||
    err?.name === 'NotFound' ||
    err?.Code === 'NoSuchKey' ||
    err?.$metadata?.httpStatusCode === 404
  );
}

export class R2ObjectStorage extends ObjectStorage {
  private readonly client: S3Client;

  constructor(
    private readonly config: R2MediaConfig,
    client?: S3Client,
  ) {
    super();
    // Same client shape as createR2BackupClient in backups/backup-r2.ts.
    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint: config.endpoint,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        forcePathStyle: true,
      });
  }

  async put(input: PutObjectInput): Promise<StoredObject> {
    const storageKey = normalizeKey(input.key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: this.config.prefix + storageKey,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.body.byteLength,
      }),
    );
    // Prefix lives only in the object key so URLs match the local driver.
    return { storageKey, url: `/api/v1/media/${storageKey.split('/').map(encodeURIComponent).join('/')}` };
  }

  async delete(storageKey: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: this.config.prefix + normalizeKey(storageKey) }),
      );
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }
    }
  }

  async get(storageKey: string): Promise<StoredObjectStream | null> {
    let key: string;
    try {
      key = normalizeKey(storageKey);
    } catch {
      return null;
    }
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: this.config.prefix + key }),
      );
      if (!result.Body) {
        return null;
      }
      return {
        stream: result.Body as Readable,
        contentType: result.ContentType,
        contentLength: result.ContentLength,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }
}
