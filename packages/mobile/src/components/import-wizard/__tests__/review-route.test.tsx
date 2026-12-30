// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  archive: { current: () => true },
  params: {} as { step?: string },
  setParams: vi.fn(),
}));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => app.params,
  useRouter: () => ({ setParams: app.setParams, canGoBack: () => true, back: vi.fn() }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native-edge-to-edge', () => ({ SystemBars: () => null }));
vi.mock('../../launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: (screenOf: unknown) => screenOf,
}));
vi.mock('../../VideoCoverFrame', () => ({ VideoCoverFrame: () => null }));
vi.mock('../../attempts/open-review', () => ({
  importSteps: ['working', 'check', 'done'],
  reviewIntent: () => ({ archive: app.archive, mode: 'add', surface: 'logbook' }),
  clearIntent: vi.fn(),
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => app.archive }));
vi.mock('../ImportWizard', () => ({
  ImportWizard: ({ asked }: { asked?: string }) => <p>{['wizard', asked].filter(Boolean).join(' ')}</p>,
}));

import ReviewRoute from '../../../../app/review-videos';

beforeEach(() => {
  app.params = {};
  app.setParams.mockClear();
});
afterEach(cleanup);

it('is the wizard, and takes the step of a message once', async () => {
  app.params = { step: 'check' };
  render(<ReviewRoute />);
  await waitFor(() => expect(screen.getByText('wizard check')).toBeTruthy());
  expect(app.setParams).toHaveBeenCalledWith({ step: undefined });
});
