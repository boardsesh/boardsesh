import React from 'react';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAppPath } from 'next/dist/shared/lib/router/utils/app-paths';
import { describe, expect, it, vi } from 'vite-plus/test';
import { documentForPath } from '@/app/lib/i18n/marketing-document-navigation';

vi.mock('server-only', () => ({}));
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'geist-variable' }) }));
const requestHeaders = new Headers({ 'x-boardsesh-locale': 'fr', 'user-agent': 'iPhone' });
vi.mock('next/headers', () => ({ headers: async () => requestHeaders }));

const { default: PublicEntityRoot } = await import('@/app/(public-entity)/layout');
const { default: PublicEntityDocument } = await import('@/app/components/providers/public-entity-document');
const { default: MarketingDocument } = await import('@/app/components/marketing/marketing-document');

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function pageRoutes(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return pageRoutes(path);
    }
    return entry.name === 'page.tsx' ? [relative(appRoot, path).replace(/\.tsx$/, '')] : [];
  });
}

describe('public entity document boundary', () => {
  it('keeps exactly the three detail routes in the public root without changing their URLs', () => {
    const routes = pageRoutes(join(appRoot, '(public-entity)'));
    expect(routes.map((route) => normalizeAppPath(`/${route}`)).sort()).toEqual([
      '/[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/view/[climb_uuid]',
      '/b/[board_slug]/[angle]/view/[climb_uuid]',
      '/gym/[gym_slug]',
    ]);
    for (const route of routes) {
      expect(existsSync(join(appRoot, route.replace('(public-entity)', '(site)') + '.tsx'))).toBe(false);
    }
    expect(documentForPath('/gym/the-wall/manage')).toBe('application');
    expect(documentForPath('/gyms/new')).toBe('application');
  });

  it('passes request locale and headers to a document without application providers', async () => {
    const root = await PublicEntityRoot({ children: <h1>Public details</h1> });
    expect(root.type).toBe(PublicEntityDocument);
    expect(root.props.locale).toBe('fr');
    expect(root.props.requestHeaders).toBe(requestHeaders);
    const document = PublicEntityDocument(root.props);
    expect(document.type).toBe(MarketingDocument);
    expect(document.props.displayFontClassName).toBe('geist-variable');
    expect(document.props.children).toEqual(<h1>Public details</h1>);
  });

  it('keeps the climb shell and eager event bridges free of application catalog and analytics imports', () => {
    const shell = readFileSync(join(appRoot, 'components/climb-front-door/config-board-layout.tsx'), 'utf8');
    expect(shell).not.toContain('I18nProvider');
    for (const path of ['components/climb-front-door/climb-handoff-cta.tsx', 'lib/gym-funnel-analytics.ts']) {
      const eventBridge = readFileSync(join(appRoot, path), 'utf8');
      expect(eventBridge).toContain('analytics-capture');
      expect(eventBridge).not.toMatch(/from ['"](?:@\/app\/lib\/|\.\/)analytics['"]/);
    }
  });
});
