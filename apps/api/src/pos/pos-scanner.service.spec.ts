import { GoneException, UnauthorizedException } from '@nestjs/common';
import { PosScannerService } from './pos-scanner.service';
import {
  PAIR_TTL_SECONDS,
  pairRedisKey,
  sessionRedisKey,
  shortCodeRedisKey,
} from './pos-scanner.constants';
import { hashOpaqueToken } from '../common/crypto/token-hash';

type RedisMock = {
  store: Map<string, string>;
  sets: Map<string, Set<string>>;
  getClient: () => {
    get: (key: string) => Promise<string | null>;
    getdel: (key: string) => Promise<string | null>;
    set: (...args: unknown[]) => Promise<string | null>;
    del: (...keys: string[]) => Promise<number>;
    incr: (key: string) => Promise<number>;
    expire: (key: string, _ttl: number) => Promise<number>;
    sadd: (key: string, member: string) => Promise<number>;
    srem: (key: string, member: string) => Promise<number>;
    smembers: (key: string) => Promise<string[]>;
    lpush: (key: string, value: string) => Promise<number>;
    brpop: (key: string, _timeout: number) => Promise<[string, string] | null>;
  };
};

function createRedisMock(): RedisMock {
  const store = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const lists = new Map<string, string[]>();
  return {
    store,
    sets,
    getClient: () => ({
      get: async (key) => store.get(key) ?? null,
      getdel: async (key) => {
        const value = store.get(key) ?? null;
        store.delete(key);
        return value;
      },
      set: async (...args: unknown[]) => {
        const key = String(args[0]);
        const value = String(args[1]);
        const mode = args.includes('NX') ? 'NX' : args.includes('XX') ? 'XX' : null;
        if (mode === 'NX' && store.has(key)) {
          return null;
        }
        if (mode === 'XX' && !store.has(key)) {
          return null;
        }
        store.set(key, value);
        return 'OK';
      },
      del: async (...keys: string[]) => {
        let n = 0;
        for (const key of keys) {
          if (store.delete(key)) {
            n += 1;
          }
          sets.delete(key);
          lists.delete(key);
        }
        return n;
      },
      incr: async (key) => {
        const next = Number(store.get(key) ?? '0') + 1;
        store.set(key, String(next));
        return next;
      },
      expire: async () => 1,
      sadd: async (key, member) => {
        let set = sets.get(key);
        if (!set) {
          set = new Set();
          sets.set(key, set);
        }
        const before = set.size;
        set.add(member);
        return set.size > before ? 1 : 0;
      },
      srem: async (key, member) => {
        const set = sets.get(key);
        if (!set?.delete(member)) {
          return 0;
        }
        return 1;
      },
      smembers: async (key) => Array.from(sets.get(key) ?? []),
      lpush: async (key, value) => {
        const list = lists.get(key) ?? [];
        list.unshift(value);
        lists.set(key, list);
        return list.length;
      },
      brpop: async (key) => {
        const list = lists.get(key);
        const value = list?.pop();
        if (!value) {
          return null;
        }
        return [key, value];
      },
    }),
  };
}

function actor(overrides: Partial<{ userId: string; tenantId: string }> = {}) {
  return {
    userId: overrides.userId ?? 'user-1',
    tenantId: overrides.tenantId ?? 'tenant-1',
    email: 'cashier@jerzyfy.in',
    name: 'Cashier',
    status: 'ACTIVE' as const,
    mustChangePassword: false,
    roles: [],
    permissions: ['pos.access' as const],
    tokenVersion: 1,
    tenantSlug: 'demo-jersey-store',
    tenantName: 'Jerzyfy',
    tokenJti: 'jti-1',
  };
}

describe('PosScannerService', () => {
  const redis = createRedisMock();
  const realtime = {
    publish: jest.fn().mockResolvedValue(undefined),
    publishToChannel: jest.fn().mockResolvedValue(undefined),
  };
  const lookup = {
    search: jest.fn(),
    barcode: jest.fn(),
  };
  const sessions = {
    requireOpenForUser: jest.fn().mockResolvedValue({ id: 'pos-session-1' }),
  };

  let service: PosScannerService;

  beforeEach(() => {
    redis.store.clear();
    redis.sets.clear();
    jest.clearAllMocks();
    process.env.NODE_ENV = 'test';
    service = new PosScannerService(
      redis as never,
      realtime as never,
      lookup as never,
      sessions as never,
    );
  });

  it('creates a pair offer bound to the open POS session', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    expect(offer.shortCode).toHaveLength(6);
    expect(offer.registerId).toBe('pos-session-1');
    expect(offer.pairUrl).toContain('/scanner?pair=');
    expect(offer.pairToken.startsWith('psp_')).toBe(true);
    const hash = hashOpaqueToken(offer.pairToken);
    expect(redis.store.get(pairRedisKey(hash))).toBeTruthy();
    expect(redis.store.get(shortCodeRedisKey('tenant-1', offer.shortCode))).toBe(hash);
  });

  it('claims a pair token once and rejects reuse', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    const claimed = await service.claim({
      pairToken: offer.pairToken,
      deviceName: 'iPhone',
    });
    expect(claimed.sessionToken.startsWith('pss_')).toBe(true);
    expect(claimed.deviceName).toBe('iPhone');
    expect(claimed.registerId).toBe('pos-session-1');

    await expect(service.claim({ pairToken: offer.pairToken })).rejects.toBeInstanceOf(GoneException);
  });

  it('requires staff auth for short-code claim and keeps codes tenant-scoped', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    await expect(service.claim({ shortCode: offer.shortCode })).rejects.toBeInstanceOf(UnauthorizedException);

    const claimed = await service.claim({
      shortCode: offer.shortCode,
      actor: actor(),
      deviceName: 'Android phone',
    });
    expect(claimed.sessionId).toBeTruthy();

    sessions.requireOpenForUser.mockResolvedValue({ id: 'pos-session-2' });
    const offer2 = await service.createPairOffer(actor({ tenantId: 'tenant-2', userId: 'user-2' }));
    // Short codes are stored per tenant, so another shop cannot claim them.
    await expect(
      service.claim({ shortCode: offer2.shortCode, actor: actor({ tenantId: 'tenant-1' }) }),
    ).rejects.toBeInstanceOf(GoneException);
  });

  it('expires unread pair records after TTL window semantics (missing redis key)', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    const hash = hashOpaqueToken(offer.pairToken);
    redis.store.delete(pairRedisKey(hash));
    await expect(service.claim({ pairToken: offer.pairToken })).rejects.toBeInstanceOf(GoneException);
    expect(PAIR_TTL_SECONDS).toBe(600);
  });

  it('revokes scanner sessions so the token no longer resolves', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    const claimed = await service.claim({ pairToken: offer.pairToken, deviceName: 'iPhone' });
    expect(await service.resolveSessionToken(claimed.sessionToken)).toBeTruthy();
    await service.disconnect(actor());
    expect(await service.resolveSessionToken(claimed.sessionToken)).toBeNull();
  });

  it('dedupes remote scans by scan id', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    const claimed = await service.claim({ pairToken: offer.pairToken });
    const session = await service.resolveSessionToken(claimed.sessionToken);
    expect(session).toBeTruthy();

    // Mark register online
    await service.touchPresence(actor());
    lookup.barcode.mockResolvedValue(null);
    lookup.search.mockResolvedValue({ items: [] });

    const first = await service.submitScan(session!, 'scan-1', 'UNKNOWN');
    expect(first.status).toBe('not_found');
    const callsAfterFirst = lookup.search.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await service.submitScan(session!, 'scan-1', 'UNKNOWN');
    expect(second).toEqual(first);
    expect(lookup.search).toHaveBeenCalledTimes(callsAfterFirst);
  });

  it('rejects scanner tokens that are not in the scanner session scope', async () => {
    expect(await service.resolveSessionToken('not-a-scanner-token')).toBeNull();
    expect(await service.resolveSessionToken('pss_missing')).toBeNull();
    // Ensure session key for a random hash is empty
    expect(redis.store.get(sessionRedisKey(hashOpaqueToken('pss_missing')))).toBeUndefined();
  });

  it('reports register offline when presence is missing', async () => {
    const offer = await service.createPairOffer(actor(), 'https://admin.jerzyfy.in/pos');
    const claimed = await service.claim({ pairToken: offer.pairToken });
    const session = await service.resolveSessionToken(claimed.sessionToken);
    const outcome = await service.submitScan(session!, 'scan-offline', 'SKU-1');
    expect(outcome.status).toBe('register_offline');
    expect(lookup.barcode).not.toHaveBeenCalled();
  });
});
