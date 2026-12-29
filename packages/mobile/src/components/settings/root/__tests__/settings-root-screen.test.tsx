// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoreFormModel } from '../../../MoreForm.types';

const { climber, form } = vi.hoisted(() => ({
  climber: { compares: false as boolean | undefined, canPost: false, isAsking: false },
  form: { model: null as MoreFormModel | null },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../task-progress/ActivitySheet', () => ({
  useActivitySheet: () => ({ open: () => {}, sheet: null }),
}));
vi.mock('../../../task-progress/use-settings-activity', () => ({ useSettingsActivity: () => null }));
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    form.model = model;
    return null;
  },
}));
vi.mock('../../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => climber.compares }));
vi.mock('../../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: climber.canPost, canWatch: climber.canPost, isAsking: climber.isAsking }),
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ scopedRouter: { push: () => {} } }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../../hooks/use-native-climb-render', () => ({
  useEffectiveBoardRenderSettings: () => ({ boardseshRendererAvailable: true }),
}));
vi.mock('../../../../lib/board-render-settings', () => ({
  useBoardRenderSettings: () => ({ settings: {}, loaded: false }),
}));
vi.mock('../../../../lib/board-render/board-look-options', () => ({ renderedBoardLookOption: () => null }));
vi.mock('../../../../lib/qa/use-qa-menu', () => ({ useQaMenu: () => ({ show: false }) }));
vi.mock('../../../../lib/home-sections', () => ({
  homeLayoutPreset: () => 'default',
  useHomeSectionLayout: () => [],
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../climbs/climbs-model', () => ({ gradeFormatOptions: () => [] }));
vi.mock('../../timers/timers-model', () => ({ restLengthSummary: () => '3:00' }));
vi.mock('../../../../settings', () => ({ useSetting: () => [180, () => {}] }));
vi.mock('../../developer/use-developer-settings-access', () => ({
  useDeveloperSettingsAccess: () => ({ allowed: false }),
}));
vi.mock('../use-sync-issues', () => ({ useSyncIssuesSection: () => null }));

import { SettingsRootScreen } from '../SettingsRootScreen';

const hasVideos = () => {
  render(<SettingsRootScreen />);
  return form.model?.sections.some(({ rows }) => rows.some(({ key }) => key === 'videos'));
};

beforeEach(() => Object.assign(climber, { compares: false, canPost: false, isAsking: false }));
afterEach(() => {
  form.model = null;
});

describe('the Videos row in Settings', () => {
  it.each([
    ['compare tries', { compares: true }],
    ['only post a video to a climb', { canPost: true }],
  ])('is there for a climber who can %s', (_what, can) => {
    Object.assign(climber, can);
    expect(hasVideos()).toBe(true);
  });

  it.each([
    ['who can do neither', {}],
    ['until the answer is in', { compares: undefined, isAsking: true }],
  ])('stays away for a climber %s', (_what, can) => {
    Object.assign(climber, can);
    expect(hasVideos()).toBe(false);
  });
});
