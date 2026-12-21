// The kiosk editor's comps switch shows only for a gym with comps (none while
// the gym-comps flag is off), or for a saved layout that already hides comps.

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Gym } from '@boardsesh/shared-schema';
import type { GymKioskOperationResult } from '@boardsesh/graphql/operations';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import KioskEditor from '../kiosk-editor';

vi.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({ t: (key: string) => tFromCatalog(namespace, key) }),
}));
vi.mock('@/app/hooks/use-entity-mutation', () => ({ useEntityMutation: () => ({ execute: vi.fn() }) }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage: vi.fn() }) }));
vi.mock('../kiosk-preview', () => ({ default: () => null }));
vi.mock('../kiosk-board-slots', () => ({ default: () => null }));
vi.mock('../kiosk-leaderboard-settings', () => ({ default: () => null }));
vi.mock('../embed-code-dialog', () => ({ default: () => null }));

const gym = { uuid: 'test-gym', name: 'Test Gym', slug: 'test-gym', isPublic: true } as Gym;

function kioskWithLayout(hideComps: boolean): GymKioskOperationResult {
  return {
    uuid: 'test-kiosk',
    name: 'Front desk',
    layout: { version: 1, boards: [], leaderboard: null, showInstallQr: false, hideComps },
  } as GymKioskOperationResult;
}

function renderEditor({ gymHasComps, hideComps }: { gymHasComps: boolean; hideComps: boolean }) {
  render(
    <KioskEditor
      gym={gym}
      kiosk={kioskWithLayout(hideComps)}
      gymBoards={[]}
      gymBoardsLoadFailed={false}
      gymHasComps={gymHasComps}
      onBack={vi.fn()}
      onSaved={vi.fn()}
      tvPath={null}
    />,
  );
}

function compsSwitch(): HTMLInputElement | null {
  return screen.queryByRole('switch', { name: 'Show comps on this screen' }) as HTMLInputElement | null;
}

afterEach(() => {
  cleanup();
});

describe('kiosk editor comps switch', () => {
  it('stays hidden for a gym with no comps', () => {
    renderEditor({ gymHasComps: false, hideComps: false });
    expect(compsSwitch()).toBeNull();
    expect(screen.queryByText('Comps')).toBeNull();
  });

  it('shows, on, for a gym with a comp', () => {
    renderEditor({ gymHasComps: true, hideComps: false });
    expect(compsSwitch()?.checked).toBe(true);
  });

  it('shows, off, for a layout that already hides comps, even with no comps', () => {
    renderEditor({ gymHasComps: false, hideComps: true });
    expect(compsSwitch()?.checked).toBe(false);
  });
});
