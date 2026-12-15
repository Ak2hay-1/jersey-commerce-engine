'use client';

import { useEffect, useRef } from 'react';
import type { PosLookupItem, PosRemoteScanEventData, PosRemoteScanOutcome } from '@jersey-commerce/types';
import { formatMoney } from '@/lib/format';
import { reportRemoteScanOutcome, touchScannerPresence } from '@/lib/pos-api';
import { useRealtime } from '@/lib/realtime';

function variantLabel(item: PosLookupItem): string {
  return [item.variant.size, item.variant.colour].filter(Boolean).join(' · ') || item.variant.sku;
}

function addedMessage(item: PosLookupItem): string {
  const sizeBit = variantLabel(item);
  const price = formatMoney(item.variant.sellingPrice);
  return sizeBit ? `Added ${item.product.name} · ${sizeBit} · ${price}` : `Added ${item.product.name} · ${price}`;
}

export function useRemoteScans(options: {
  registerId: string | null | undefined;
  busy: boolean;
  onAdd: (item: PosLookupItem) => Promise<void>;
  onNeedSize: (scan: PosRemoteScanEventData) => void;
}): void {
  const { subscribe } = useRealtime();
  const handled = useRef(new Set<string>());
  const busyRef = useRef(options.busy);
  const onAddRef = useRef(options.onAdd);
  const onNeedSizeRef = useRef(options.onNeedSize);
  busyRef.current = options.busy;
  onAddRef.current = options.onAdd;
  onNeedSizeRef.current = options.onNeedSize;

  useEffect(() => {
    if (!options.registerId) {
      return;
    }
    let stopped = false;
    const beat = (): void => {
      void touchScannerPresence().catch(() => undefined);
    };
    beat();
    const timer = window.setInterval(beat, 10_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      void stopped;
    };
  }, [options.registerId]);

  useEffect(() => {
    if (!options.registerId) {
      return;
    }
    const registerId = options.registerId;
    return subscribe((event) => {
      if (event.entity !== 'PosRemoteScan' || event.action !== 'pos.remote_scan') {
        return;
      }
      const data = event.data as unknown as PosRemoteScanEventData | undefined;
      if (!data || data.registerId !== registerId || !data.scanId) {
        return;
      }
      if (handled.current.has(data.scanId)) {
        return;
      }
      handled.current.add(data.scanId);
      void (async () => {
        try {
          if (!data.items?.length) {
            await reportRemoteScanOutcome({
              scanId: data.scanId,
              status: 'not_found',
              message: 'No product found',
            });
            return;
          }
          if (data.items.length > 1) {
            onNeedSizeRef.current(data);
            await reportRemoteScanOutcome({
              scanId: data.scanId,
              status: 'need_size',
              message: 'Pick size on desktop',
              productName: data.items[0]?.product.name,
            });
            return;
          }
          const item = data.items[0]!;
          if (item.stockStatus === 'OUT_OF_STOCK') {
            await reportRemoteScanOutcome({
              scanId: data.scanId,
              status: 'out_of_stock',
              message: 'Out of stock',
              productName: item.product.name,
              variantLabel: variantLabel(item),
              price: item.variant.sellingPrice,
            });
            return;
          }
          if (busyRef.current) {
            await reportRemoteScanOutcome({
              scanId: data.scanId,
              status: 'error',
              message: 'Register is busy — try again',
            });
            handled.current.delete(data.scanId);
            return;
          }
          await onAddRef.current(item);
          const outcome: PosRemoteScanOutcome = {
            scanId: data.scanId,
            status: 'added',
            message: addedMessage(item),
            productName: item.product.name,
            variantLabel: variantLabel(item),
            price: item.variant.sellingPrice,
          };
          await reportRemoteScanOutcome(outcome);
        } catch (err) {
          handled.current.delete(data.scanId);
          await reportRemoteScanOutcome({
            scanId: data.scanId,
            status: 'error',
            message: err instanceof Error ? err.message : 'Unable to add item',
          }).catch(() => undefined);
        }
      })();
    });
  }, [options.registerId, subscribe]);
}

export function remoteScanOutcomeMessage(outcome: PosRemoteScanOutcome): string {
  switch (outcome.status) {
    case 'added':
      return outcome.message || 'Added to cart';
    case 'out_of_stock':
      return outcome.message || 'Out of stock';
    case 'not_found':
      return outcome.message || 'No product found';
    case 'need_size':
      return outcome.message || 'Pick size on desktop';
    case 'register_offline':
      return outcome.message || 'Register not connected';
    default:
      return outcome.message || 'Scan failed';
  }
}
