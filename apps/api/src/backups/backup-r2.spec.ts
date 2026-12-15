import { DeleteObjectCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { ENCRYPTED_APP_BACKUP_EXTENSION, ENCRYPTED_BACKUP_EXTENSION } from './backup-crypto';
import {
  backupObjectKey,
  backupObjectPrefix,
  deleteBackupObject,
  listBackupObjects,
  pruneR2Backups,
  resolveR2BackupConfig,
} from './backup-r2';

describe('resolveR2BackupConfig', () => {
  const full = {
    R2_ACCOUNT_ID: 'acct123',
    R2_ACCESS_KEY_ID: 'key',
    R2_SECRET_ACCESS_KEY: 'secret',
    R2_BACKUP_BUCKET: 'jerzyfy-backups',
  };

  it('returns null when any required field is missing', () => {
    expect(resolveR2BackupConfig({})).toBeNull();
    expect(resolveR2BackupConfig({ ...full, R2_ACCESS_KEY_ID: '' })).toBeNull();
    expect(resolveR2BackupConfig({ ...full, R2_SECRET_ACCESS_KEY: '  ' })).toBeNull();
    expect(resolveR2BackupConfig({ ...full, R2_BACKUP_BUCKET: '' })).toBeNull();
    expect(
      resolveR2BackupConfig({
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
        R2_BACKUP_BUCKET: 'jerzyfy-backups',
      }),
    ).toBeNull();
  });

  it('builds the Cloudflare endpoint from account id', () => {
    expect(resolveR2BackupConfig(full)).toEqual({
      endpoint: 'https://acct123.r2.cloudflarestorage.com',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      bucket: 'jerzyfy-backups',
    });
  });

  it('prefers R2_ENDPOINT override and allows omitting account id', () => {
    expect(
      resolveR2BackupConfig({
        R2_ENDPOINT: 'https://custom.example/r2',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
        R2_BACKUP_BUCKET: 'jerzyfy-backups',
      }),
    ).toEqual({
      endpoint: 'https://custom.example/r2',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      bucket: 'jerzyfy-backups',
    });
  });
});

describe('backupObjectKey / backupObjectPrefix', () => {
  it('nests under backups/{slug}/ with a sanitized slug', () => {
    expect(backupObjectPrefix('Demo Jersey Store!')).toBe('backups/Demo-Jersey-Store/');
    expect(backupObjectKey('Demo Jersey Store!', `jersey-Demo-Jersey-Store-2026${ENCRYPTED_BACKUP_EXTENSION}`)).toBe(
      `backups/Demo-Jersey-Store/jersey-Demo-Jersey-Store-2026${ENCRYPTED_BACKUP_EXTENSION}`,
    );
    expect(
      backupObjectKey('Demo Jersey Store!', `jersey-Demo-Jersey-Store-2026${ENCRYPTED_APP_BACKUP_EXTENSION}`),
    ).toBe(`backups/Demo-Jersey-Store/jersey-Demo-Jersey-Store-2026${ENCRYPTED_APP_BACKUP_EXTENSION}`);
  });

  it('uses only the basename of the file name', () => {
    expect(backupObjectKey('jerzyfy', '/tmp/evil/jersey-jerzyfy-x.json.gz')).toBe(
      'backups/jerzyfy/jersey-jerzyfy-x.json.gz',
    );
  });
});

describe('pruneR2Backups / deleteBackupObject (shared bucket safety)', () => {
  const config = { endpoint: 'https://x', accessKeyId: 'k', secretAccessKey: 's', bucket: 'shared' };
  const backupKey = `backups/jerzyfy/jersey-jerzyfy-2026${ENCRYPTED_BACKUP_EXTENSION}`;

  it('never lists or deletes media/... keys even if the listing returns them', async () => {
    const send = jest.fn(async (command: unknown) => {
      if (command instanceof ListObjectsV2Command) {
        return {
          Contents: [
            { Key: `media/products/jersey-jerzyfy-evil${ENCRYPTED_BACKUP_EXTENSION}`, LastModified: new Date(1) },
            { Key: 'media/products/a.webp', LastModified: new Date(2) },
            { Key: backupKey, LastModified: new Date(3) },
          ],
        };
      }
      return {};
    });
    const client = { send } as unknown as S3Client;

    const listed = await listBackupObjects(client, config, 'jerzyfy');
    expect(listed.map((o) => o.key)).toEqual([backupKey]);
    expect((send.mock.calls[0]?.[0] as ListObjectsV2Command).input.Prefix).toBe('backups/jerzyfy/');

    send.mockClear();
    await pruneR2Backups(client, config, 'jerzyfy', 0);
    const deleted = send.mock.calls
      .map(([command]) => command)
      .filter((command): command is DeleteObjectCommand => command instanceof DeleteObjectCommand)
      .map((command) => command.input.Key);
    expect(deleted).toEqual([backupKey]);
  });

  it('refuses to delete a key outside backups/', async () => {
    const send = jest.fn();
    const client = { send } as unknown as S3Client;
    await expect(deleteBackupObject(client, config, 'media/products/a.webp')).rejects.toThrow(/non-backup/);
    await expect(deleteBackupObject(client, config, 'backups/../media/a.webp')).rejects.toThrow(/non-backup/);
    expect(send).not.toHaveBeenCalled();
  });
});
