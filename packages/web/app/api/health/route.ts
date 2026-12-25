import { buildDocsUrl } from '@boardsesh/docs-links';
import { isRetainedNextAssetsEnabled } from '@/config/retained-next-assets.mjs';
import { NextResponse } from 'next/server';
import { BUILD_RELEASE } from './build-release';
import { getDeveloperDocsState } from '@/app/lib/developer-apps/docs-access';
import type { MarketingRuntimeCapabilities } from '@/app/lib/marketing-runtime-capabilities';
import { hasMonthlyLinks, readSupportLinksConfig } from '@/app/support/support-links';

// Railway's healthcheck (see railway.web.toml) hits this on every deploy and
// periodically thereafter. It MUST stay dependency-free: no database, no
// backend/GraphQL calls, no Aurora proxying. A transient DB blip must not
// fail the deploy healthcheck or trigger a restart loop on an otherwise
// healthy web process.
export const dynamic = 'force-dynamic';

export type HealthResponse = {
  status: 'ok';
  deploymentId: string;
  release: string;
  marketing: MarketingRuntimeCapabilities;
  staticAssets: { retainedNextAssets: boolean };
};

export async function GET() {
  // The Railway post-deploy smoke compares this immutable build identity with
  // the commit it just published. That keeps a healthy but unrelated origin —
  // or the previous container after a no-op redeploy — from satisfying the
  // cutover gate. The fallback keeps local and Vercel development useful.
  const response: HealthResponse = {
    status: 'ok',
    deploymentId: process.env.RAILWAY_DEPLOYMENT_ID?.trim() || 'unknown',
    release: BUILD_RELEASE,
    staticAssets: { retainedNextAssets: isRetainedNextAssetsEnabled() },
    marketing: {
      enableExpoAuthBridge: process.env.BOARDSESH_WEB === '1',
      developerHref: buildDocsUrl(getDeveloperDocsState() === 'unavailable' ? 'api' : 'developers'),
      hasMonthlySupport: hasMonthlyLinks(readSupportLinksConfig()),
    },
  };

  return NextResponse.json(response, {
    headers: {
      // `no-transform` tells Next to send this small answer without compressing it.
      'Cache-Control': 'no-store, no-transform',
    },
  });
}
