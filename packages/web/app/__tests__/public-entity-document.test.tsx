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
  it('keeps exactly the three detail routes and the shared video in the public root without changing their URLs', () => {
    const routes = pageRoutes(join(appRoot, '(public-entity)'));
    expect(routes.map((route) => normalizeAppPath(`/${route}`)).sort()).toEqual([
      '/[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/view/[climb_uuid]',
      '/b/[board_slug]/[angle]/view/[climb_uuid]',
      '/gym/[gym_slug]',
      '/video',
    ]);
    for (const route of routes) {
      expect(existsSync(join(appRoot, route.replace('(public-entity)', '(site)') + '.tsx'))).toBe(false);
    }
    expect(documentForPath('/gym/the-wall/manage')).toBe('application');
    expect(documentForPath('/gyms/new')).toBe('application');
    // A soft navigation into or out of a shared video swaps the document like the other detail pages.
    expect(documentForPath('/video?id=0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d')).toBe('public-entity');
    expect(documentForPath('/es/video?id=0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d')).toBe('public-entity');
    expect(documentForPath('/video-rules')).toBe('application');
  });

  it('renders the shared video without a user-agent guess, as the same HTML for every visitor', () => {
    const neutral = PublicEntityDocument({
      locale: 'en-US',
      requestHeaders: new Headers({ 'x-boardsesh-pathname': '/video', 'user-agent': 'iPhone' }),
      children: null,
    });
    expect(neutral.props.sharedHtml).toBe(true);
    expect(neutral.props.initialBrowser).toBeUndefined();
    const gym = PublicEntityDocument({
      locale: 'en-US',
      requestHeaders: new Headers({ 'x-boardsesh-pathname': '/gym/the-wall', 'user-agent': 'iPhone' }),
      children: null,
    });
    expect(gym.props.sharedHtml).toBe(false);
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
