'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  PosCartDto,
  PosLookupItem,
  PosPaymentInput,
  PosRemoteScanEventData,
  PosSaleDto,
} from '@jersey-commerce/types';
import { Button, cn } from '@jersey-commerce/ui';
import { X } from 'lucide-react';
import { CartPanel } from '@/components/cart-panel';
import { CustomerDialog } from '@/components/customer-dialog';
import { PaymentDialog } from '@/components/payment-dialog';
import { PhoneScannerConnect } from '@/components/phone-scanner-connect';
import { ProductSearch } from '@/components/product-search';
import { ReceiptDialog } from '@/components/receipt-dialog';
import { isNetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import {
  addCartItem,
  clearCart,
  completeSale,
  ensureCart,
  holdCart,
  reportRemoteScanOutcome,
  updateCart,
  updateCartItem,
  removeCartItem,
} from '@/lib/pos-api';
import { usePosSession } from '@/lib/session';
import { useRealtimeReload } from '@/lib/realtime';
import { useRemoteScans } from '@/lib/use-remote-scans';

function variantLabel(item: PosLookupItem): string {
  return [item.variant.size, item.variant.colour].filter(Boolean).join(' · ') || item.variant.sku;
}

export default function RegisterPage(): React.JSX.Element {
  const auth = useAuth();
  const { session, refresh: refreshSession } = usePosSession();
  const [cart, setCart] = useState<PosCartDto | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [sale, setSale] = useState<PosSaleDto | null>(null);
  const [remoteSizeScan, setRemoteSizeScan] = useState<PosRemoteScanEventData | null>(null);
  const [addingId, setAddingId] = useState('');

  const loadCart = useCallback(async () => {
    const next = await ensureCart();
    setCart(next);
    return next;
  }, []);

  useEffect(() => {
    void loadCart().catch((err: Error) => setError(err.message));
  }, [loadCart]);

  useRealtimeReload(
    (event) => event.entity === 'PosCart' || event.entity === 'PosCartItem',
    () => {
      void loadCart().catch((err: Error) => setError(err.message));
    },
  );

  async function mutate(action: () => Promise<PosCartDto>): Promise<void> {
    setBusy(true);
    setError('');
    try {
      setCart(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cart update failed');
      throw err;
    } finally {
      setBusy(false);
    }
  }

  const addLookup = useCallback(async (item: PosLookupItem): Promise<void> => {
    await mutate(async () => {
      await ensureCart();
      return addCartItem({ productVariantId: item.variant.id, quantity: 1 });
    });
  }, []);

  useRemoteScans({
    registerId: session?.id,
    busy,
    onAdd: addLookup,
    onNeedSize: setRemoteSizeScan,
  });

  async function pickRemoteSize(item: PosLookupItem): Promise<void> {
    if (!remoteSizeScan || item.stockStatus === 'OUT_OF_STOCK' || busy) {
      return;
    }
    setAddingId(item.variant.id);
    try {
      await addLookup(item);
      const sizeBit = variantLabel(item);
      const message = sizeBit
        ? `Added ${item.product.name} · ${sizeBit} · ${formatMoney(item.variant.sellingPrice)}`
        : `Added ${item.product.name} · ${formatMoney(item.variant.sellingPrice)}`;
      await reportRemoteScanOutcome({
        scanId: remoteSizeScan.scanId,
        status: 'added',
        message,
        productName: item.product.name,
        variantLabel: sizeBit,
        price: item.variant.sellingPrice,
      });
      setRemoteSizeScan(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add item');
    } finally {
      setAddingId('');
    }
  }

  async function onComplete(payments: PosPaymentInput[]): Promise<void> {
    if (!cart) {
      return;
    }
    const input = { cartId: cart.id, payments };
    let completed: PosSaleDto;
    try {
      completed = await completeSale(input);
    } catch (error) {
      if (!isNetworkError(error)) {
        throw error;
      }
      // Safe to repeat: the API returns the sale already created from this cart instead of charging twice.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        completed = await completeSale(input);
      } catch (retryError) {
        if (isNetworkError(retryError)) {
          throw new Error('Connection lost. Check the network and press Complete sale again — the sale will not be duplicated.');
        }
        throw retryError;
      }
    }
    setSale(completed);
    setPayOpen(false);
    setReceiptOpen(true);
    await refreshSession();
    setCart(await ensureCart());
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_26rem] xl:grid-cols-[minmax(0,1.7fr)_30rem]">
      <div className="min-w-0 space-y-3">
        {error ? (
          <p className="rounded-2xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <PhoneScannerConnect />
        <ProductSearch onAdd={addLookup} busy={busy} />
      </div>
      <div className="min-w-0 lg:sticky lg:top-24 lg:h-[calc(100vh-8rem)]">
        <CartPanel
          cart={cart}
          canDiscount={auth.can('sales.discount')}
          busy={busy}
          onQuantity={(id, quantity) => mutate(() => updateCartItem(id, { quantity }))}
          onRemove={(id) => mutate(() => removeCartItem(id))}
          onLineDiscount={(id, discountType, discountValue) =>
            mutate(() => updateCartItem(id, { discountType, discountValue }))
          }
          onCartDiscount={(discountType, discountValue) => mutate(() => updateCart({ discountType, discountValue }))}
          onHold={async () => {
            if (!cart) {
              return;
            }
            await mutate(() => holdCart(cart.id));
            await loadCart();
          }}
          onClear={() => mutate(() => clearCart())}
          onCustomer={() => setCustomerOpen(true)}
          onPay={() => setPayOpen(true)}
        />
      </div>
      <CustomerDialog
        open={customerOpen}
        onOpenChange={setCustomerOpen}
        cart={cart}
        canCreate={auth.can('customers.create')}
        onWalkIn={() => mutate(() => updateCart({ walkIn: true }))}
        onAttach={(customerId) => mutate(() => updateCart({ customerId }))}
        onCreate={(newCustomer) => mutate(() => updateCart({ newCustomer }))}
      />
      <PaymentDialog open={payOpen} onOpenChange={setPayOpen} cart={cart} onComplete={onComplete} />
      <ReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        sale={sale}
        onNewSale={() => {
          setSale(null);
          void loadCart();
        }}
      />

      {remoteSizeScan ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl bg-card p-4 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="text-base font-semibold">{remoteSizeScan.items[0]?.product.name ?? 'Choose size'}</p>
                <p className="text-sm text-muted-foreground">Phone scan matched several sizes — pick one for the cart.</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close size picker"
                onClick={() => setRemoteSizeScan(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {remoteSizeScan.items.map((item) => {
                const out = item.stockStatus === 'OUT_OF_STOCK';
                return (
                  <button
                    key={item.variant.id}
                    type="button"
                    disabled={out || busy || addingId === item.variant.id}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left',
                      out && 'opacity-50',
                    )}
                    onClick={() => void pickRemoteSize(item)}
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{variantLabel(item)}</p>
                      <p className="truncate text-xs text-muted-foreground">{item.variant.sku}</p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold">{formatMoney(item.variant.sellingPrice)}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
