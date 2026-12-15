'use client';

import { useState, type ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@jersey-commerce/ui';
import { DEFAULT_STOREFRONT_GUIDES, type StorefrontGuidesConfig } from '@jersey-commerce/types';
import { useStore } from '../providers/store-provider';

const headCell = 'py-2.5 pr-3 font-semibold';
const rowHead = 'py-2.5 pr-3 font-heading text-base font-semibold uppercase text-foreground';

export function SizeChartTables({ guides }: { guides: StorefrontGuidesConfig }): React.JSX.Element {
  const players = guides.playerSizeChartRows ?? [];
  const hasSleeve = guides.sizeChartRows.some((row) => row.sleeve);
  return (
    <div className="space-y-8">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[18rem] border-collapse text-left text-sm md:text-base">
          <caption className="pb-3 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground">
            Fan / Master / Retro / Jacket <span className="text-muted-foreground">— inches</span>
          </caption>
          <thead>
            <tr className="border-b border-foreground/15 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
              <th scope="col" className={headCell}>
                Size
              </th>
              <th scope="col" className={headCell}>
                Chest
              </th>
              <th scope="col" className={headCell}>
                Length
              </th>
              {hasSleeve ? (
                <th scope="col" className={headCell}>
                  Sleeves
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {guides.sizeChartRows.map((row) => (
              <tr key={row.size} className="border-b border-foreground/10">
                <th scope="row" className={rowHead}>
                  {row.size}
                </th>
                <td className="tabular py-2.5 pr-3 text-muted-foreground">{row.chest}</td>
                <td className="tabular py-2.5 pr-3 text-muted-foreground">{row.length}</td>
                {hasSleeve ? (
                  <td className="tabular py-2.5 pr-3 text-muted-foreground">{row.sleeve ?? '—'}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {players.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[18rem] border-collapse text-left text-sm md:text-base">
            <caption className="pb-3 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground">
              Player Quality <span className="text-muted-foreground">— inches, slimmer fit</span>
            </caption>
            <thead>
              <tr className="border-b border-foreground/15 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                <th scope="col" className={headCell}>
                  Size
                </th>
                <th scope="col" className={headCell}>
                  Chest
                </th>
              </tr>
            </thead>
            <tbody>
              {players.map((row) => (
                <tr key={row.size} className="border-b border-foreground/10">
                  <th scope="row" className={rowHead}>
                    {row.size}
                  </th>
                  <td className="tabular py-2.5 pr-3 text-muted-foreground">{row.chest}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function SizeGuideBody({ guides }: { guides: StorefrontGuidesConfig }): React.JSX.Element {
  return (
    <div className="space-y-4">
      <p>{guides.sizeChartIntro}</p>
      <SizeChartTables guides={guides} />
      {guides.sizeChartNote ? (
        <p className="text-xs text-muted-foreground">{guides.sizeChartNote}</p>
      ) : null}
    </div>
  );
}

export function SizeGuideDialog({ trigger }: { trigger: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const store = useStore();
  const guides = store.website.chrome?.guides ?? DEFAULT_STOREFRONT_GUIDES;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90svh] max-w-md overflow-y-auto border-white/10 bg-[hsl(var(--surface-1))] text-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl uppercase tracking-wide">
            Size guide
          </DialogTitle>
          <DialogDescription className="sr-only">
            Jersey chest, length and sleeve measurements in inches.
          </DialogDescription>
        </DialogHeader>
        <SizeGuideBody guides={guides} />
      </DialogContent>
    </Dialog>
  );
}
