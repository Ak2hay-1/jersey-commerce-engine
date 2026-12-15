import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { LocalObjectStorage } from './local-storage.service';
import { R2ObjectStorage, resolveR2MediaConfig } from './r2-storage.service';
import { createObjectStorage, storageDriver } from './storage.module';

const baseConfig = { endpoint: 'https://x', accessKeyId: 'k', secretAccessKey: 's', bucket: 'media-bucket' };

function makeStorage(prefix = 'media/') {
  const send = jest.fn();
  const storage = new R2ObjectStorage({ ...baseConfig, prefix }, { send } as unknown as S3Client);
  return { storage, send };
}

describe('R2ObjectStorage', () => {
  it('put applies the prefix to the object key but not to storageKey or URL', async () => {
    const { storage, send } = makeStorage();
    send.mockResolvedValue({});
    const body = Buffer.from('img');
    const result = await storage.put({ tenantId: 't', key: '\\t1/products/a b.webp', body, contentType: 'image/webp' });

    expect(result).toEqual({ storageKey: 't1/products/a b.webp', url: '/api/v1/media/t1/products/a%20b.webp' });
    const command = send.mock.calls[0][0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: 'media-bucket',
      Key: 'media/t1/products/a b.webp',
      Body: body,
      ContentType: 'image/webp',
      ContentLength: 3,
    });
  });

  it('delete removes prefix+key and ignores NoSuchKey', async () => {
    const { storage, send } = makeStorage();
    send.mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
    await expect(storage.delete('t1/a.webp')).resolves.toBeUndefined();
    const command = send.mock.calls[0][0] as DeleteObjectCommand;
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: 'media-bucket', Key: 'media/t1/a.webp' });

    send.mockRejectedValueOnce(new Error('boom'));
    await expect(storage.delete('t1/a.webp')).rejects.toThrow('boom');
  });

  it('get returns the stream and metadata', async () => {
    const { storage, send } = makeStorage('');
    const stream = Readable.from(['x']);
    send.mockResolvedValue({ Body: stream, ContentType: 'image/png', ContentLength: 1 });
    await expect(storage.get('t1/a.png')).resolves.toEqual({ stream, contentType: 'image/png', contentLength: 1 });
    const command = send.mock.calls[0][0] as GetObjectCommand;
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({ Bucket: 'media-bucket', Key: 't1/a.png' });
  });

  it('get returns null on NoSuchKey / 404', async () => {
    const { storage, send } = makeStorage();
    send.mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));
    await expect(storage.get('t1/a.png')).resolves.toBeNull();
    send.mockRejectedValueOnce(Object.assign(new Error('nf'), { $metadata: { httpStatusCode: 404 } }));
    await expect(storage.get('t1/a.png')).resolves.toBeNull();
  });

  it('rejects .. and empty keys without calling R2', async () => {
    const { storage, send } = makeStorage();
    await expect(
      storage.put({ tenantId: 't', key: 't1/../x.png', body: Buffer.from('x'), contentType: 'image/png' }),
    ).rejects.toThrow('Invalid storage key.');
    await expect(storage.put({ tenantId: 't', key: '/', body: Buffer.from('x'), contentType: 'image/png' })).rejects.toThrow(
      'Invalid storage key.',
    );
    await expect(storage.delete('../x')).rejects.toThrow('Invalid storage key.');
    await expect(storage.get('../x')).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('resolveR2MediaConfig', () => {
  const env = { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_MEDIA_BUCKET: 'm' };

  it('normalises the prefix to no leading slash and exactly one trailing slash', () => {
    expect(resolveR2MediaConfig(env).config?.prefix).toBe('');
    expect(resolveR2MediaConfig({ ...env, R2_MEDIA_PREFIX: '//media//' }).config).toEqual({
      endpoint: 'https://acct.r2.cloudflarestorage.com',
      accessKeyId: 'k',
      secretAccessKey: 's',
      bucket: 'm',
      prefix: 'media/',
    });
  });

  it('lists missing env var names', () => {
    expect(resolveR2MediaConfig({}).missing).toEqual([
      'R2_ACCOUNT_ID (or R2_ENDPOINT)',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_MEDIA_BUCKET',
    ]);
  });
});

describe('storage driver selection', () => {
  const local = new LocalObjectStorage('/tmp/uploads', '/api/v1/media');

  it('defaults to local and rejects unknown drivers', () => {
    expect(storageDriver({})).toBe('local');
    expect(createObjectStorage(local, {})).toBe(local);
    expect(() => storageDriver({ STORAGE_DRIVER: 's3' })).toThrow(/Unsupported STORAGE_DRIVER/);
  });

  it('selects R2 and fails fast naming missing env vars only', () => {
    expect(() => createObjectStorage(local, { STORAGE_DRIVER: ' R2 ', R2_ACCESS_KEY_ID: 'secret-value' })).toThrow(
      'STORAGE_DRIVER=r2 requires these env vars: R2_ACCOUNT_ID (or R2_ENDPOINT), R2_SECRET_ACCESS_KEY, R2_MEDIA_BUCKET.',
    );
    const r2 = createObjectStorage(local, {
      STORAGE_DRIVER: 'r2',
      R2_ENDPOINT: 'https://e',
      R2_ACCESS_KEY_ID: 'k',
      R2_SECRET_ACCESS_KEY: 's',
      R2_MEDIA_BUCKET: 'm',
    });
    expect(r2).toBeInstanceOf(R2ObjectStorage);
  });
});
