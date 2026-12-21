// /kiosk/dev-comp-preview/{state}: the comp TV screens over hand-written
// fixtures in the shape of Sandbox's TB2 Comp. Development only: every other
// build answers 404. `?theme=light` previews the light kiosk theme.

import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildCompScreenModel, type KioskTheme } from '@boardsesh/kiosk';
import {
  SANDBOX_BOARD,
  SANDBOX_NORMAL_CONTENT_CLIMB,
  SANDBOX_OPEN_BOARD_CLIMB,
  SANDBOX_COMP_UUID,
  buildCompScreenFixture,
  isCompScreenFixtureName,
} from '@boardsesh/kiosk/comp-fixtures';
import { getBoardImageDetailsForBoard } from '@/app/lib/board-image-details';
import { getLocale } from '@/app/lib/i18n/get-locale';
import { NOINDEX_FOLLOW_ROBOTS } from '@/app/lib/seo/metadata';
import I18nProvider from '@/app/components/providers/i18n-provider';
import KioskThemeScope from '@/app/components/kiosk/kiosk-theme-scope';
import CompScreen from '@/app/components/kiosk/comp/comp-screen';
import CompLeadUpPreview from './comp-lead-up-preview';

export const metadata: Metadata = { robots: NOINDEX_FOLLOW_ROBOTS };

type DevCompPreviewProps = {
  params: Promise<{ state: string }>;
  searchParams: Promise<{ theme?: string }>;
};

const PREVIEW_GYM = { name: 'Sandbox', logoUrl: null };
const PREVIEW_FOLLOW_URL = `https://www.boardsesh.com/gym/sandbox/comp/${SANDBOX_COMP_UUID}`;

export default async function DevCompPreviewPage(props: DevCompPreviewProps) {
  if (process.env.NODE_ENV !== 'development') {
    notFound();
  }
  const [{ state }, { theme }, locale] = await Promise.all([props.params, props.searchParams, getLocale()]);
  if (!isCompScreenFixtureName(state)) {
    notFound();
  }
  const kioskTheme: KioskTheme = theme === 'light' ? 'light' : 'dark';
  const fixture = buildCompScreenFixture(state);
  const model = buildCompScreenModel(fixture.snapshot, fixture.now);
  if (model === null) {
    notFound();
  }
  const board = getBoardImageDetailsForBoard({
    board_name: SANDBOX_BOARD.boardType,
    layout_id: SANDBOX_BOARD.layoutId,
    size_id: SANDBOX_BOARD.sizeId,
    set_ids: [...SANDBOX_BOARD.setIds],
  });

  return (
    <I18nProvider locale={locale} namespaces={['common', 'kiosk']}>
      <KioskThemeScope gym={{}} theme={kioskTheme}>
        {model.kind === 'lead_up' ? (
          <CompLeadUpPreview
            model={model}
            board={board}
            theme={kioskTheme}
            followUrl={PREVIEW_FOLLOW_URL}
            normalClimb={SANDBOX_NORMAL_CONTENT_CLIMB}
          />
        ) : (
          <CompScreen
            model={model}
            gym={PREVIEW_GYM}
            board={board}
            theme={kioskTheme}
            followUrl={PREVIEW_FOLLOW_URL}
            wallClimb={
              model.kind === 'doors_open'
                ? {
                    frames: SANDBOX_OPEN_BOARD_CLIMB.frames,
                    name: SANDBOX_OPEN_BOARD_CLIMB.name,
                    gradeLabel: SANDBOX_OPEN_BOARD_CLIMB.grade,
                    angle: SANDBOX_OPEN_BOARD_CLIMB.angle,
                    mirrored: SANDBOX_OPEN_BOARD_CLIMB.mirrored,
                  }
                : null
            }
          />
        )}
      </KioskThemeScope>
    </I18nProvider>
  );
}
