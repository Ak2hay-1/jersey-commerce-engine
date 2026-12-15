import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  forwardRef,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { parseScanValue } from '@jersey-commerce/utils';
import type {
  PosLookupItem,
  PosRemoteScanEventData,
  PosRemoteScanOutcome,
  PosScannerDevice,
  PosScannerPairOffer,
  PosScannerPairStatus,
  PosScannerSessionDto,
} from '@jersey-commerce/types';
import { createOpaqueToken, hashOpaqueToken } from '../common/crypto/token-hash';
import type { AuthPrincipal } from '../common/context/request-context';
import { RedisService } from '../redis/redis.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PosLookupService } from './pos-lookup.service';
import { PosSessionService } from './pos-session.service';
import {
  PAIR_TTL_SECONDS,
  PAIR_TOKEN_PREFIX,
  PRESENCE_TTL_SECONDS,
  SCAN_WAIT_SECONDS,
  SCANNER_TOKEN_PREFIX,
  SESSION_TTL_SECONDS,
  SHORT_CODE_ALPHABET,
  OUTCOME_TTL_SECONDS,
  dedupeKey,
  outcomeWaitKey,
  pairRedisKey,
  presenceKey,
  registerOfferKey,
  registerSessionsKey,
  scanRateKey,
  scannerRealtimeChannel,
  sessionIdRedisKey,
  sessionRedisKey,
  shortCodeRedisKey,
} from './pos-scanner.constants';

interface PairRecord {
  tenantId: string;
  userId: string;
  registerId: string;
  shortCode: string;
  pairTokenHash: string;
  createdAt: string;
  claimed?: boolean;
}

interface SessionRecord {
  sessionId: string;
  tenantId: string;
  userId: string;
  registerId: string;
  deviceName: string;
  tokenHash: string;
  pairedAt: string;
  expiresAt: string;
}

const SCAN_RATE_LIMIT = 60;
const SCAN_RATE_WINDOW_SECONDS = 60;

@Injectable()
export class PosScannerService {
  constructor(
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
    private readonly lookup: PosLookupService,
    @Inject(forwardRef(() => PosSessionService))
    private readonly sessions: PosSessionService,
  ) {}

  scannerRealtimeChannel(sessionId: string): string {
    return scannerRealtimeChannel(sessionId);
  }

  async createPairOffer(actor: AuthPrincipal, pairBaseUrl?: string): Promise<PosScannerPairOffer> {
    const posSession = await this.sessions.requireOpenForUser(actor.tenantId, actor.userId);
    const registerId = posSession.id;
    await this.clearOffer(registerId);

    const pairToken = createOpaqueToken(PAIR_TOKEN_PREFIX);
    const pairTokenHash = hashOpaqueToken(pairToken);
    const shortCode = await this.allocateShortCode(actor.tenantId);
    const createdAt = new Date().toISOString();
    const record: PairRecord = {
      tenantId: actor.tenantId,
      userId: actor.userId,
      registerId,
      shortCode,
      pairTokenHash,
      createdAt,
    };

    const client = this.redis.getClient();
    await client.set(pairRedisKey(pairTokenHash), JSON.stringify(record), 'EX', PAIR_TTL_SECONDS);
    await client.set(shortCodeRedisKey(actor.tenantId, shortCode), pairTokenHash, 'EX', PAIR_TTL_SECONDS);
    await client.set(
      registerOfferKey(registerId),
      JSON.stringify({ pairTokenHash, shortCode, createdAt }),
      'EX',
      PAIR_TTL_SECONDS,
    );

    const base = (pairBaseUrl?.trim() || this.defaultPairBaseUrl()).replace(/\/$/, '');
    const pairUrl = `${base}/scanner?pair=${encodeURIComponent(pairToken)}`;
    return {
      pairToken,
      shortCode,
      pairUrl,
      registerId,
      expiresAt: new Date(Date.now() + PAIR_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async getPairStatus(actor: AuthPrincipal): Promise<PosScannerPairStatus> {
    const posSession = await this.sessions.requireOpenForUser(actor.tenantId, actor.userId);
    const registerId = posSession.id;
    const offer = await this.readActiveOffer(registerId);
    const devices = await this.listDevices(registerId);
    const registerOnline = await this.isRegisterOnline(registerId);
    return { registerId, offer, devices, registerOnline };
  }

  async touchPresence(actor: AuthPrincipal): Promise<{ ok: true; registerId: string }> {
    const posSession = await this.sessions.requireOpenForUser(actor.tenantId, actor.userId);
    await this.redis.getClient().set(presenceKey(posSession.id), '1', 'EX', PRESENCE_TTL_SECONDS);
    return { ok: true, registerId: posSession.id };
  }

  async disconnect(actor: AuthPrincipal, sessionId?: string): Promise<{ ok: true }> {
    const posSession = await this.sessions.requireOpenForUser(actor.tenantId, actor.userId);
    if (sessionId) {
      await this.revokeSession(sessionId, actor.tenantId, posSession.id);
    } else {
      await this.revokeAllForRegister(posSession.id);
      await this.clearOffer(posSession.id);
    }
    return { ok: true };
  }

  async revokeAllForRegister(registerId: string): Promise<void> {
    const client = this.redis.getClient();
    const sessionIds = await client.smembers(registerSessionsKey(registerId));
    for (const sessionId of sessionIds) {
      await this.revokeSessionById(sessionId);
    }
    await client.del(registerSessionsKey(registerId));
    await this.clearOffer(registerId);
    await client.del(presenceKey(registerId));
  }

  async claim(input: {
    pairToken?: string;
    shortCode?: string;
    deviceName?: string;
    actor?: AuthPrincipal | null;
  }): Promise<PosScannerSessionDto> {
    const deviceName = (input.deviceName?.trim() || 'Phone scanner').slice(0, 80);
    let pairHash: string | undefined;
    let pair: PairRecord | null = null;

    if (input.pairToken?.trim()) {
      pairHash = hashOpaqueToken(input.pairToken.trim());
      pair = await this.readPair(pairHash);
    } else if (input.shortCode?.trim()) {
      if (!input.actor) {
        throw new UnauthorizedException('Sign in on the phone to pair with a short code.');
      }
      const code = input.shortCode.trim().toUpperCase();
      pairHash = (await this.redis.getClient().get(shortCodeRedisKey(input.actor.tenantId, code))) ?? undefined;
      if (!pairHash) {
        throw new GoneException('This pairing code is invalid or has expired.');
      }
      pair = await this.readPair(pairHash);
      if (pair && pair.tenantId !== input.actor.tenantId) {
        throw new ForbiddenException('Pairing code does not match this shop.');
      }
    } else {
      throw new BadRequestException('Provide a pair token or a short code.');
    }

    if (!pair || !pairHash) {
      throw new GoneException('This pairing link is invalid or has expired.');
    }
    if (pair.claimed) {
      throw new GoneException('This pairing code was already used. Generate a new one on the register.');
    }

    // Single-use claim: atomically delete the pair record (GETDEL when available, else GET+DEL race window is tiny).
    const client = this.redis.getClient();
    const pairKey = pairRedisKey(pairHash);
    const removed = await client.getdel(pairKey);
    if (!removed) {
      throw new GoneException('This pairing link is invalid or has expired.');
    }

    const sessionId = randomUUID();
    const sessionToken = createOpaqueToken(SCANNER_TOKEN_PREFIX);
    const tokenHash = hashOpaqueToken(sessionToken);
    const pairedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
    const session: SessionRecord = {
      sessionId,
      tenantId: pair.tenantId,
      userId: pair.userId,
      registerId: pair.registerId,
      deviceName,
      tokenHash,
      pairedAt,
      expiresAt,
    };

    await client.set(sessionRedisKey(tokenHash), JSON.stringify(session), 'EX', SESSION_TTL_SECONDS);
    await client.set(sessionIdRedisKey(sessionId), tokenHash, 'EX', SESSION_TTL_SECONDS);
    await client.sadd(registerSessionsKey(pair.registerId), sessionId);
    await client.expire(registerSessionsKey(pair.registerId), SESSION_TTL_SECONDS);

    await client.del(pairRedisKey(pairHash));
    await client.del(shortCodeRedisKey(pair.tenantId, pair.shortCode));
    await client.del(registerOfferKey(pair.registerId));

    await this.realtime.publish({
      action: 'pos.scanner.paired',
      entity: 'PosScannerSession',
      entityId: sessionId,
      tenantId: pair.tenantId,
      data: {
        registerId: pair.registerId,
        sessionId,
        deviceName,
        pairedAt,
      },
    });

    return {
      sessionId,
      registerId: pair.registerId,
      deviceName,
      sessionToken,
      expiresAt,
      registerOnline: await this.isRegisterOnline(pair.registerId),
    };
  }

  async resolveSessionToken(token: string): Promise<SessionRecord | null> {
    const raw = token.trim();
    if (!raw.startsWith(SCANNER_TOKEN_PREFIX)) {
      return null;
    }
    const hash = hashOpaqueToken(raw);
    const stored = await this.redis.getClient().get(sessionRedisKey(hash));
    if (!stored) {
      return null;
    }
    try {
      return JSON.parse(stored) as SessionRecord;
    } catch {
      return null;
    }
  }

  async getSessionView(session: SessionRecord): Promise<{
    sessionId: string;
    registerId: string;
    deviceName: string;
    expiresAt: string;
    registerOnline: boolean;
  }> {
    return {
      sessionId: session.sessionId,
      registerId: session.registerId,
      deviceName: session.deviceName,
      expiresAt: session.expiresAt,
      registerOnline: await this.isRegisterOnline(session.registerId),
    };
  }

  async submitScan(session: SessionRecord, scanId: string, rawValue: string): Promise<PosRemoteScanOutcome> {
    await this.consumeScanRate(session.sessionId);

    const id = scanId.trim();
    const raw = rawValue.trim();
    if (!id || !raw) {
      throw new BadRequestException('scanId and rawValue are required.');
    }

    const existing = await this.readDedupe(session.registerId, id);
    if (existing) {
      return existing;
    }

    if (!(await this.isRegisterOnline(session.registerId))) {
      const offline: PosRemoteScanOutcome = {
        scanId: id,
        status: 'register_offline',
        message: 'Register not connected',
      };
      await this.storeDedupe(session.registerId, offline);
      return offline;
    }

    const items = await this.resolveScanItems(raw);
    if (items.length === 0) {
      const notFound: PosRemoteScanOutcome = {
        scanId: id,
        status: 'not_found',
        message: 'No product found',
      };
      await this.storeDedupe(session.registerId, notFound);
      await this.publishOutcome(session, notFound);
      return notFound;
    }

    if (items.length === 1 && items[0]?.stockStatus === 'OUT_OF_STOCK') {
      const item = items[0];
      const oos: PosRemoteScanOutcome = {
        scanId: id,
        status: 'out_of_stock',
        message: 'Out of stock',
        productName: item.product.name,
        variantLabel: variantLabel(item),
        price: item.variant.sellingPrice,
      };
      await this.storeDedupe(session.registerId, oos);
      await this.publishOutcome(session, oos);
      // Still notify desktop so the cashier sees the attempt.
      await this.emitRemoteScan(session, id, raw, items);
      return oos;
    }

    await this.emitRemoteScan(session, id, raw, items);
    const waited = await this.waitForOutcome(id);
    if (waited) {
      return waited;
    }

    // Desktop may still complete; do not dedupe as failure so a late outcome can land.
    return {
      scanId: id,
      status: 'register_offline',
      message: 'Register not connected',
    };
  }

  async reportOutcome(actor: AuthPrincipal, outcome: PosRemoteScanOutcome): Promise<{ ok: true }> {
    const posSession = await this.sessions.requireOpenForUser(actor.tenantId, actor.userId);
    const existing = await this.readDedupe(posSession.id, outcome.scanId);
    // Allow a follow-up "added" after the cashier picks a size; block true duplicates.
    if (existing && !(existing.status === 'need_size' && outcome.status === 'added')) {
      return { ok: true };
    }
    await this.storeDedupe(posSession.id, outcome);
    await this.redis.getClient().lpush(outcomeWaitKey(outcome.scanId), JSON.stringify(outcome));
    await this.redis.getClient().expire(outcomeWaitKey(outcome.scanId), OUTCOME_TTL_SECONDS);

    // Notify the phone session(s) on this register.
    const sessionIds = await this.redis.getClient().smembers(registerSessionsKey(posSession.id));
    for (const sessionId of sessionIds) {
      await this.realtime.publishToChannel(scannerRealtimeChannel(sessionId), {
        action: 'pos.remote_scan.outcome',
        entity: 'PosRemoteScan',
        entityId: outcome.scanId,
        data: outcome as unknown as Record<string, unknown>,
      });
    }
    return { ok: true };
  }

  private async emitRemoteScan(
    session: SessionRecord,
    scanId: string,
    rawValue: string,
    items: PosLookupItem[],
  ): Promise<void> {
    const data: PosRemoteScanEventData = {
      registerId: session.registerId,
      sessionId: session.sessionId,
      scanId,
      rawValue,
      items,
    };
    await this.realtime.publish({
      action: 'pos.remote_scan',
      entity: 'PosRemoteScan',
      entityId: scanId,
      tenantId: session.tenantId,
      data: data as unknown as Record<string, unknown>,
    });
  }

  private async publishOutcome(session: SessionRecord, outcome: PosRemoteScanOutcome): Promise<void> {
    await this.realtime.publishToChannel(scannerRealtimeChannel(session.sessionId), {
      action: 'pos.remote_scan.outcome',
      entity: 'PosRemoteScan',
      entityId: outcome.scanId,
      data: outcome as unknown as Record<string, unknown>,
    });
  }

  private async resolveScanItems(rawInput: string): Promise<PosLookupItem[]> {
    const parsed = parseScanValue(rawInput);
    if (!parsed.lookupQuery) {
      return [];
    }

    if (parsed.sku) {
      const bySku = await this.lookup.search({ sku: parsed.sku, limit: 24 });
      if (bySku.items.length) {
        return bySku.items;
      }
    }

    const barcodeCandidate = parsed.sku ? undefined : parsed.lookupQuery;
    if (barcodeCandidate) {
      const scanned = await this.lookup.barcode(barcodeCandidate);
      if (scanned) {
        return [scanned];
      }
      const bySku = await this.lookup.search({ sku: barcodeCandidate, limit: 24 });
      if (bySku.items.length) {
        return bySku.items;
      }
    }

    if (parsed.slug) {
      const bySlug = await this.lookup.search({ slug: parsed.slug, limit: 24 });
      if (bySlug.items.length) {
        return bySlug.items;
      }
    }

    const payload = await this.lookup.search({ q: parsed.lookupQuery, limit: 24 });
    return payload.items;
  }

  private async waitForOutcome(scanId: string): Promise<PosRemoteScanOutcome | null> {
    try {
      const result = await this.redis.getClient().brpop(outcomeWaitKey(scanId), SCAN_WAIT_SECONDS);
      if (!result?.[1]) {
        return null;
      }
      return JSON.parse(result[1]) as PosRemoteScanOutcome;
    } catch {
      return null;
    }
  }

  private async storeDedupe(registerId: string, outcome: PosRemoteScanOutcome): Promise<void> {
    await this.redis
      .getClient()
      .set(dedupeKey(registerId, outcome.scanId), JSON.stringify(outcome), 'EX', OUTCOME_TTL_SECONDS);
  }

  private async readDedupe(registerId: string, scanId: string): Promise<PosRemoteScanOutcome | null> {
    const raw = await this.redis.getClient().get(dedupeKey(registerId, scanId));
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as PosRemoteScanOutcome;
    } catch {
      return null;
    }
  }

  private async isRegisterOnline(registerId: string): Promise<boolean> {
    return Boolean(await this.redis.getClient().get(presenceKey(registerId)));
  }

  private async listDevices(registerId: string): Promise<PosScannerDevice[]> {
    const client = this.redis.getClient();
    const sessionIds = await client.smembers(registerSessionsKey(registerId));
    const devices: PosScannerDevice[] = [];
    for (const sessionId of sessionIds) {
      const tokenHash = await client.get(sessionIdRedisKey(sessionId));
      if (!tokenHash) {
        await client.srem(registerSessionsKey(registerId), sessionId);
        continue;
      }
      const raw = await client.get(sessionRedisKey(tokenHash));
      if (!raw) {
        await client.srem(registerSessionsKey(registerId), sessionId);
        continue;
      }
      try {
        const session = JSON.parse(raw) as SessionRecord;
        devices.push({
          sessionId: session.sessionId,
          deviceName: session.deviceName,
          pairedAt: session.pairedAt,
        });
      } catch {
        await client.srem(registerSessionsKey(registerId), sessionId);
      }
    }
    return devices;
  }

  private async readActiveOffer(registerId: string): Promise<PosScannerPairOffer | null> {
    const metaRaw = await this.redis.getClient().get(registerOfferKey(registerId));
    if (!metaRaw) {
      return null;
    }
    try {
      const meta = JSON.parse(metaRaw) as { pairTokenHash: string; shortCode: string; createdAt: string };
      const pair = await this.readPair(meta.pairTokenHash);
      if (!pair || pair.claimed) {
        return null;
      }
      // pairToken is not recoverable from the hash — desktop must keep the token from create response.
      // Status endpoint returns shortCode + registerId for UI refresh without regenerating the QR secret.
      return {
        pairToken: '',
        shortCode: pair.shortCode,
        pairUrl: '',
        registerId,
        expiresAt: new Date(new Date(meta.createdAt).getTime() + PAIR_TTL_SECONDS * 1000).toISOString(),
      };
    } catch {
      return null;
    }
  }

  private async readPair(pairTokenHash: string): Promise<PairRecord | null> {
    const raw = await this.redis.getClient().get(pairRedisKey(pairTokenHash));
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as PairRecord;
    } catch {
      return null;
    }
  }

  private async clearOffer(registerId: string): Promise<void> {
    const client = this.redis.getClient();
    const metaRaw = await client.get(registerOfferKey(registerId));
    if (metaRaw) {
      try {
        const meta = JSON.parse(metaRaw) as { pairTokenHash: string; shortCode: string };
        const pair = await this.readPair(meta.pairTokenHash);
        if (pair) {
          await client.del(shortCodeRedisKey(pair.tenantId, pair.shortCode));
        }
        await client.del(pairRedisKey(meta.pairTokenHash));
      } catch {
        // ignore corrupt offer
      }
    }
    await client.del(registerOfferKey(registerId));
  }

  private async revokeSession(sessionId: string, tenantId: string, registerId: string): Promise<void> {
    const tokenHash = await this.redis.getClient().get(sessionIdRedisKey(sessionId));
    if (!tokenHash) {
      return;
    }
    const raw = await this.redis.getClient().get(sessionRedisKey(tokenHash));
    if (raw) {
      try {
        const session = JSON.parse(raw) as SessionRecord;
        if (session.tenantId !== tenantId || session.registerId !== registerId) {
          throw new ForbiddenException('Scanner session does not belong to this register.');
        }
      } catch (error) {
        if (error instanceof ForbiddenException) {
          throw error;
        }
      }
    }
    await this.revokeSessionById(sessionId);
  }

  private async revokeSessionById(sessionId: string): Promise<void> {
    const client = this.redis.getClient();
    const tokenHash = await client.get(sessionIdRedisKey(sessionId));
    if (tokenHash) {
      const raw = await client.get(sessionRedisKey(tokenHash));
      if (raw) {
        try {
          const session = JSON.parse(raw) as SessionRecord;
          await client.srem(registerSessionsKey(session.registerId), sessionId);
        } catch {
          // ignore
        }
      }
      await client.del(sessionRedisKey(tokenHash));
    }
    await client.del(sessionIdRedisKey(sessionId));
  }

  private async allocateShortCode(tenantId: string): Promise<string> {
    const client = this.redis.getClient();
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const code = randomShortCode();
      const key = shortCodeRedisKey(tenantId, code);
      const created = await client.set(key, 'pending', 'EX', PAIR_TTL_SECONDS, 'NX');
      if (created === 'OK') {
        return code;
      }
    }
    throw new ServiceUnavailableException('Unable to allocate a pairing code. Try again.');
  }

  private async consumeScanRate(sessionId: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    const key = scanRateKey(sessionId);
    try {
      const client = this.redis.getClient();
      const hits = await client.incr(key);
      if (hits === 1) {
        await client.expire(key, SCAN_RATE_WINDOW_SECONDS);
      }
      if (hits > SCAN_RATE_LIMIT) {
        throw new HttpException('Too many scans. Slow down and try again.', HttpStatus.TOO_MANY_REQUESTS);
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException('Scanner temporarily unavailable.');
    }
  }

  private defaultPairBaseUrl(): string {
    const fromEnv = process.env.NEXT_PUBLIC_STAFF_URL?.trim() || process.env.STAFF_PORTAL_URL?.trim();
    if (fromEnv) {
      return `${fromEnv.replace(/\/$/, '')}/pos`;
    }
    return 'https://admin.jerzyfy.in/pos';
  }
}

function randomShortCode(): string {
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += SHORT_CODE_ALPHABET[bytes[i]! % SHORT_CODE_ALPHABET.length];
  }
  return code;
}

function variantLabel(item: PosLookupItem): string {
  return [item.variant.size, item.variant.colour].filter(Boolean).join(' · ') || item.variant.sku;
}
