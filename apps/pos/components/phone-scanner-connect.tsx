'use client';

import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Button } from '@jersey-commerce/ui';
import type { PosScannerDevice, PosScannerPairOffer } from '@jersey-commerce/types';
import { Smartphone, X } from 'lucide-react';
import {
  createScannerPair,
  disconnectScanner,
  getScannerPairStatus,
} from '@/lib/pos-api';
import { posPublicBaseUrl } from '@/lib/scanner-session';
import { useRealtime } from '@/lib/realtime';

export function PhoneScannerConnect(): React.JSX.Element {
  const { subscribe } = useRealtime();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offer, setOffer] = useState<PosScannerPairOffer | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [devices, setDevices] = useState<PosScannerDevice[]>([]);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await getScannerPairStatus();
      setDevices(status.devices);
      if (status.offer?.shortCode && offer && status.offer.shortCode === offer.shortCode) {
        // keep local offer (includes pairToken / QR url)
      } else if (!status.offer) {
        setOffer(null);
        setQrDataUrl('');
      }
    } catch {
      // ignore status blips while pairing UI is closed
    }
  }, [offer]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    return subscribe((event) => {
      if (event.entity === 'PosScannerSession') {
        void refreshStatus();
      }
    });
  }, [refreshStatus, subscribe]);

  async function startPairing(): Promise<void> {
    setBusy(true);
    setError('');
    setOpen(true);
    try {
      const next = await createScannerPair(posPublicBaseUrl());
      setOffer(next);
      const dataUrl = await QRCode.toDataURL(next.pairUrl, {
        margin: 1,
        width: 240,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start pairing');
    } finally {
      setBusy(false);
    }
  }

  async function onDisconnect(sessionId?: string): Promise<void> {
    setBusy(true);
    setError('');
    try {
      await disconnectScanner(sessionId);
      if (!sessionId) {
        setOffer(null);
        setQrDataUrl('');
        setOpen(false);
      }
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect');
    } finally {
      setBusy(false);
    }
  }

  const connectedLabel =
    devices.length === 1
      ? `Phone scanner connected (${devices[0]!.deviceName})`
      : devices.length > 1
        ? `${devices.length} phone scanners connected`
        : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {connectedLabel ? (
          <>
            <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800">
              {connectedLabel}
            </p>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void onDisconnect()}>
              Disconnect
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void startPairing()}>
              Add another phone
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void startPairing()}>
            <Smartphone className="mr-2 h-4 w-4" />
            Connect phone scanner
          </Button>
        )}
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {open && offer ? (
        <div className="relative rounded-2xl border border-border bg-card p-4 shadow-sm">
          <button
            type="button"
            className="absolute right-3 top-3 rounded-full p-1 text-muted-foreground hover:bg-muted"
            aria-label="Close pairing"
            onClick={() => setOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
          <p className="pr-8 text-sm font-semibold">Scan with the phone camera</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Opens the scanner page. Pairing expires in 10 minutes. The phone does not need to be logged in.
          </p>
          <div className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- static QR data URL
              <img src={qrDataUrl} alt="Phone scanner pairing QR code" className="h-44 w-44 rounded-xl border bg-white p-2" />
            ) : (
              <div className="flex h-44 w-44 items-center justify-center rounded-xl border bg-muted text-sm text-muted-foreground">
                Preparing…
              </div>
            )}
            <div className="space-y-2 text-center sm:text-left">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Or type this code</p>
              <p className="font-mono text-3xl font-semibold tracking-[0.35em]">{offer.shortCode}</p>
              <p className="text-xs text-muted-foreground">
                On a logged-in phone open <span className="font-medium">/pos/scanner</span> and enter the code.
              </p>
              {devices.length > 0 ? (
                <ul className="space-y-1 text-left text-sm">
                  {devices.map((device) => (
                    <li key={device.sessionId} className="flex items-center justify-between gap-2">
                      <span>{device.deviceName}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onDisconnect(device.sessionId)}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Waiting for a phone…</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
