export const PAIR_TTL_SECONDS = 10 * 60;
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
export const PRESENCE_TTL_SECONDS = 30;
export const OUTCOME_TTL_SECONDS = 24 * 60 * 60;
export const SCAN_WAIT_SECONDS = 2;
export const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const SCANNER_TOKEN_PREFIX = 'pss_';
export const PAIR_TOKEN_PREFIX = 'psp_';

export function pairRedisKey(tokenHash: string): string {
  return `pos-scanner:pair:${tokenHash}`;
}

export function shortCodeRedisKey(tenantId: string, shortCode: string): string {
  return `pos-scanner:code:${tenantId}:${shortCode}`;
}

export function sessionRedisKey(tokenHash: string): string {
  return `pos-scanner:session:${tokenHash}`;
}

export function sessionIdRedisKey(sessionId: string): string {
  return `pos-scanner:session-id:${sessionId}`;
}

export function registerSessionsKey(registerId: string): string {
  return `pos-scanner:register:${registerId}:sessions`;
}

export function registerOfferKey(registerId: string): string {
  return `pos-scanner:register:${registerId}:offer`;
}

export function presenceKey(registerId: string): string {
  return `pos-scanner:presence:${registerId}`;
}

export function dedupeKey(registerId: string, scanId: string): string {
  return `pos-scanner:dedupe:${registerId}:${scanId}`;
}

export function outcomeWaitKey(scanId: string): string {
  return `pos-scanner:outcome-wait:${scanId}`;
}

export function scannerRealtimeChannel(sessionId: string): string {
  return `pos-scanner:${sessionId}`;
}

export function scanRateKey(sessionId: string): string {
  return `pos-scanner:rl:${sessionId}`;
}
