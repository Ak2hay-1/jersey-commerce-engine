import type { Metadata } from 'next';
import Link from 'next/link';
import { DEFAULT_STOREFRONT_GUIDES } from '@jersey-commerce/types';
import { serverTenantOptions } from '../../lib/server-options';
import { cachedBootstrap, tenantKey } from '../../lib/cached-store';
import { Magnetic } from '../../components/motion/magnetic';
import { Reveal } from '../../components/motion/reveal';
import { SplitHeading } from '../../components/motion/split-heading';
import { pageShare } from '../../lib/page-meta';
import { SizeChartTables } from '../../components/catalog/size-guide-dialog';

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  return pageShare({
    title: 'Size Chart',
    description:
      'Jerzyfy jersey size chart in inches — Fan, Master, Retro, Jacket and Player Quality fits.',
    path: '/size-chart',
  });
}

export default async function SizeChartPage(): Promise<React.JSX.Element> {
  let guides = DEFAULT_STOREFRONT_GUIDES;
  try {
    const options = await serverTenantOptions();
    const store = await cachedBootstrap(tenantKey(options));
    const saved = store.website.chrome?.guides;
    if (saved) {
      guides = {
        ...guides,
        sizeChartIntro: saved.sizeChartIntro || guides.sizeChartIntro,
        sizeChartRows: saved.sizeChartRows?.length ? saved.sizeChartRows : guides.sizeChartRows,
        playerSizeChartRows: saved.playerSizeChartRows?.length
          ? saved.playerSizeChartRows
          : guides.playerSizeChartRows,
        sizeChartNote: saved.sizeChartNote || guides.sizeChartNote,
      };
    }
  } catch {
    // Defaults still render offline.
  }
  const intro = guides.sizeChartIntro;
  const note = guides.sizeChartNote;

  return (
    <div className="mx-auto max-w-3xl store-gutter py-12 md:py-24">
      <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
        Guides
      </p>
      <SplitHeading
        as="h1"
        text="Size Chart"
        className="mt-4 break-words font-heading text-[clamp(2rem,10vw,4.5rem)] uppercase leading-[0.9] md:text-7xl"
      />
      <Reveal className="mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground md:text-lg">
        <p>{intro}</p>
      </Reveal>

      <Reveal className="mt-10 border-t border-foreground/10 pt-8">
        <SizeChartTables guides={guides} />
        {note ? <p className="mt-6 text-sm leading-relaxed text-muted-foreground">{note}</p> : null}
      </Reveal>

      <div className="mt-12 flex flex-wrap gap-3">
        <Magnetic className="inline-block">
          <Link href="/quality-check" className="store-pill border border-foreground/20 px-8 py-3">
            Quality check
          </Link>
        </Magnetic>
        <Magnetic className="inline-block">
          <Link href="/products" className="store-pill bg-foreground px-8 py-3 text-background">
            Shop jerseys
          </Link>
        </Magnetic>
      </div>
    </div>
  );
}
