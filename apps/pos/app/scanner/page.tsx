'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input } from '@jersey-commerce/ui';
import type { PosRemoteScanOutcome } from '@jersey-commerce/types';
import { openRealtimeSocket } from '@jersey-commerce/utils';
import { CameraScanner } from '@/components/camera-scanner';
import { getApiUrl } from '@/lib/env';
import { useAuth } from '@/lib/auth';
import {
  claimScannerSession,
  clearScannerSession,
  getScannerSessionStatus,
  readScannerSession,
  storeScannerSession,
  submitRemoteScan,
  type StoredScannerSession,
} from '@/lib/scanner-session';
import { remoteScanOutcomeMessage } from '@/lib/use-remote-scans';
import { requestWakeLock } from '@/lib/wake-lock';

type HistoryItem = {
  id: string;
  at: string;
  rawValue: string;
  message: string;
};

function newScanId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `scan_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function PhoneScannerPage(): React.JSX.Element {
  const auth = useAuth();
  const [session, setSession] = useState<StoredScannerSession | null>(null);
  const [registerOnline, setRegisterOnline] = useState(false);
  const [socketLive, setSocketLive] = useState(false);
  const [error, setError] = useState('');
  const [pairing, setPairing] = useState(false);
  const [shortCode, setShortCode] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [bootstrapped, setBootstrapped] = useState(false);

  const pairToken = useMemo(() => {
    if (typeof window === 'undefined') {
      return '';
    }
    return new URLSearchParams(window.location.search).get('pair')?.trim() || '';
  }, []);

  const pushHistory = useCallback((rawValue: string, message: string, id: string) => {
    setHistory((prev) => [{ id, at: new Date().toISOString(), rawValue, message }, ...prev].slice(0, 10));
  }, []);

  const activate = useCallback(async (next: StoredScannerSession, online?: boolean) => {
    setSession(next);
    if (typeof online === 'boolean') {
      setRegisterOnline(online);
    }
    if (typeof window !== 'undefined' && window.location.search.includes('pair=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('pair');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot(): Promise<void> {
      const existing = readScannerSession();
      if (existing) {
        try {
          const status = await getScannerSessionStatus();
          if (cancelled) {
            return;
          }
          await activate(existing, status.registerOnline);
          setBootstrapped(true);
          return;
        } catch {
          clearScannerSession();
        }
      }
      if (pairToken) {
        setPairing(true);
        try {
          const claimed = await claimScannerSession({
            pairToken,
            deviceName: guessDeviceName(),
          });
          if (cancelled) {
            return;
          }
          const stored = storeScannerSession(claimed);
          await activate(stored, claimed.registerOnline);
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : 'Unable to pair this phone');
          }
        } finally {
          if (!cancelled) {
            setPairing(false);
          }
        }
      }
      if (!cancelled) {
        setBootstrapped(true);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [activate, pairToken]);

  useEffect(() => {
    if (!session?.sessionToken) {
      setSocketLive(false);
      return;
    }
    const handle = openRealtimeSocket({
      apiUrl: getApiUrl(),
      token: () => readScannerSession()?.sessionToken ?? session.sessionToken,
      onEvent: (event) => {
        if (event.entity === 'PosRemoteScan' && event.action === 'pos.remote_scan.outcome') {
          const outcome = event.data as unknown as PosRemoteScanOutcome | undefined;
          if (outcome?.scanId && outcome.message) {
            pushHistory(outcome.scanId, remoteScanOutcomeMessage(outcome), outcome.scanId);
          }
        }
      },
      onStatus: setSocketLive,
      offlineDebounceMs: 1500,
    });
    return () => handle.close();
  }, [pushHistory, session?.sessionToken]);

  useEffect(() => {
    if (!session) {
      return;
    }
    let release = (): void => undefined;
    void requestWakeLock().then((lock) => {
      release = lock.release;
    });
    const onVisible = (): void => {
      if (!document.hidden) {
        release();
        void requestWakeLock().then((lock) => {
          release = lock.release;
        });
        void getScannerSessionStatus()
          .then((status) => setRegisterOnline(status.registerOnline))
          .catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const poll = window.setInterval(() => {
      void getScannerSessionStatus()
        .then((status) => setRegisterOnline(status.registerOnline))
        .catch(() => undefined);
    }, 15_000);
    return () => {
      release();
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(poll);
    };
  }, [session]);

  async function onShortCode(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError('');
    setPairing(true);
    try {
      const claimed = await claimScannerSession({
        shortCode: shortCode.trim().toUpperCase(),
        deviceName: guessDeviceName(),
      });
      const stored = storeScannerSession(claimed);
      await activate(stored, claimed.registerOnline);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to pair with that code');
    } finally {
      setPairing(false);
    }
  }

  async function onRelay(rawValue: string): Promise<string> {
    const scanId = newScanId();
    const outcome = await submitRemoteScan({ scanId, rawValue });
    const message = remoteScanOutcomeMessage(outcome);
    pushHistory(rawValue, message, scanId);
    setRegisterOnline(outcome.status !== 'register_offline');
    return message;
  }

  function disconnect(): void {
    clearScannerSession();
    setSession(null);
    setHistory([]);
    setRegisterOnline(false);
  }

  if (!bootstrapped) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-black px-6 text-center text-sm text-white/80">
        Starting phone scanner…
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-dvh flex-col bg-slate-950 px-4 py-8 text-white">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-white/50">Jerzyfy POS</p>
            <h1 className="mt-2 text-2xl font-semibold">Phone scanner</h1>
            <p className="mt-2 text-sm text-white/70">
              Pair with the desktop register. This phone only sends scans — cart and payment stay on the till.
            </p>
          </div>
          {error ? <p className="rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{error}</p> : null}
          {pairing ? <p className="text-sm text-white/70">Pairing…</p> : null}
          <form className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-4" onSubmit={(e) => void onShortCode(e)}>
            <label className="block text-sm font-medium" htmlFor="short-code">
              6-character code
            </label>
            <Input
              id="short-code"
              value={shortCode}
              onChange={(event) => setShortCode(event.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="ABC123"
              className="h-12 border-white/20 bg-black/40 font-mono text-lg tracking-[0.35em] text-white"
            />
            <Button type="submit" className="h-12 w-full" disabled={pairing || shortCode.trim().length !== 6}>
              {auth.user ? 'Connect with code' : 'Connect (sign in required for code)'}
            </Button>
            {!auth.user ? (
              <p className="text-xs text-white/50">
                QR pairing works without login. Short codes need a staff session on this phone.
              </p>
            ) : null}
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-dvh bg-black text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[60] flex items-start justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 pb-8 pt-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Phone scanner</p>
          <p className="truncate text-xs text-white/70">
            {registerOnline ? 'Register connected' : 'Register not connected'}
            {socketLive ? ' · live' : ' · reconnecting'}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="pointer-events-auto bg-white/15 text-white"
          onClick={disconnect}
        >
          Disconnect
        </Button>
      </div>

      <CameraScanner
        open
        mode="relay"
        hideContinuousToggle
        title="Scan for the till"
        subtitle={registerOnline ? 'Adds to the desktop cart' : 'Waiting for the register…'}
        onClose={() => undefined}
        onRelay={onRelay}
      />

      {history.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[60] max-h-36 overflow-hidden bg-gradient-to-t from-black via-black/90 to-transparent px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-8">
          <ul className="space-y-1 overflow-y-auto text-xs text-white/80">
            {history.map((item) => (
              <li key={item.id} className="truncate rounded-lg bg-white/10 px-2 py-1.5">
                {item.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function guessDeviceName(): string {
  if (typeof navigator === 'undefined') {
    return 'Phone scanner';
  }
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) {
    return 'iPhone';
  }
  if (/iPad/i.test(ua)) {
    return 'iPad';
  }
  if (/Android/i.test(ua)) {
    return 'Android phone';
  }
  return 'Phone scanner';
}
