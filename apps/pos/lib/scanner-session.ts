import type { PosRemoteScanOutcome, PosScannerSessionDto } from '@jersey-commerce/types';
import { getApiUrl } from './env';
import { ApiError, readAccessToken } from './api';

const SESSION_KEY = 'jersey-pos-scanner-session';

export type StoredScannerSession = {
  sessionToken: string;
  sessionId: string;
  registerId: string;
  deviceName: string;
  expiresAt: string;
};

export function readScannerSession(): StoredScannerSession | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as StoredScannerSession;
    if (!parsed.sessionToken || !parsed.sessionId) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function storeScannerSession(session: PosScannerSessionDto): StoredScannerSession {
  const stored: StoredScannerSession = {
    sessionToken: session.sessionToken,
    sessionId: session.sessionId,
    registerId: session.registerId,
    deviceName: session.deviceName,
    expiresAt: session.expiresAt,
  };
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  return stored;
}

export function clearScannerSession(): void {
  window.localStorage.removeItem(SESSION_KEY);
}

async function parseBody<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(
      response.ok ? 'Unexpected response from the server.' : `Server error (HTTP ${response.status}).`,
      response.status,
      'BAD_RESPONSE',
    );
  }
  const payload = (await response.json()) as
    | { success: true; data: T }
    | { success: false; error: { message: string; code?: string } };
  if (!payload.success) {
    throw new ApiError(payload.error.message, response.status, payload.error.code);
  }
  return payload.data;
}

export async function scannerApiRequest<T>(
  path: string,
  init: RequestInit = {},
  sessionToken?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('content-type') && init.body && !(init.body instanceof FormData)) {
    headers.set('content-type', 'application/json');
  }
  const token = sessionToken || readScannerSession()?.sessionToken;
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  } else {
    const staff = readAccessToken();
    if (staff) {
      headers.set('authorization', `Bearer ${staff}`);
    }
  }
  let response: Response;
  try {
    response = await fetch(`${getApiUrl()}/api/v1${path}`, { ...init, headers, credentials: 'include' });
  } catch {
    throw new ApiError('Network error. Check the phone connection and try again.', 0, 'NETWORK_ERROR');
  }
  if (response.status === 401) {
    clearScannerSession();
  }
  return parseBody<T>(response);
}

export function claimScannerSession(input: {
  pairToken?: string;
  shortCode?: string;
  deviceName?: string;
}): Promise<PosScannerSessionDto> {
  return scannerApiRequest('/pos/scanner/claim', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getScannerSessionStatus(): Promise<{
  sessionId: string;
  registerId: string;
  deviceName: string;
  expiresAt: string;
  registerOnline: boolean;
}> {
  return scannerApiRequest('/pos/scanner/session');
}

export function submitRemoteScan(input: {
  scanId: string;
  rawValue: string;
}): Promise<PosRemoteScanOutcome> {
  return scannerApiRequest('/pos/scanner/scans', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function posPublicBaseUrl(): string {
  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/$/, '');
  if (typeof window === 'undefined') {
    return basePath ? `https://admin.jerzyfy.in${basePath}` : 'https://admin.jerzyfy.in/pos';
  }
  return `${window.location.origin}${basePath}`;
}
