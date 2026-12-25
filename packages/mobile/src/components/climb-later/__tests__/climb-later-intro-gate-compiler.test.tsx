// @vitest-environment jsdom
import * as React from 'react';
import * as compilerRuntime from 'react/compiler-runtime';
import * as jsxRuntime from 'react/jsx-runtime';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compileProductionModule } from '../../../../test/compile-production-module';
import type { ClimbLaterIntroContent } from '../../../lib/climb-later/climb-later-intro-rule';
import * as rule from '../../../lib/climb-later/climb-later-intro-rule';

// React Compiler keeps the first answer of a read it cannot see change. The gate once read
// "has this account seen it" that way: seen, closed, and up again in the same launch. The
// other tests run the source uncompiled and cannot tell.
const stored = new Map<string, string>();
const app = { profile: { id: 'ana', createdAt: '2025-01-01T00:00:00Z' } };
const stopped = vi.fn();
const watching = vi.fn((_userId: string) => stopped);
let takeTurn: (content: ClimbLaterIntroContent) => void;
let closeSheet: () => void;

const compiled = (path: string, imports: Record<string, unknown>) =>
  compileProductionModule(path, import.meta.url, {
    react: React,
    'react/compiler-runtime': compilerRuntime,
    'react/jsx-runtime': jsxRuntime,
    ...imports,
  });
const introState = compiled('../../../lib/climb-later/climb-later-intro-state.ts', {
  'react-native-mmkv': {
    createMMKV: () => ({
      getString: (key: string) => stored.get(key),
      set: (key: string, answer: string) => void stored.set(key, answer),
    }),
  },
  './climb-later-intro-rule': rule,
});
const owed = compiled('../../../hooks/use-climb-later-intro-owed.ts', {
  '../lib/climb-later/climb-later-intro-rule': rule,
  '../lib/climb-later/climb-later-intro-state': introState,
  '../lib/graphql/hooks': { useProfile: () => ({ data: app.profile }) },
});
const { ClimbLaterIntroGate } = compiled('../ClimbLaterIntroGate.tsx', {
  'react-native': { Platform: { OS: 'ios' } },
  'expo-linking': { addEventListener: () => ({ remove: () => {} }) },
  'expo-router': { useSegments: () => ['(tabs)', 'climbs'] },
  '../../hooks/use-climb-later-intro-owed': owed,
  '../../hooks/use-climb-later-intro-turn': {
    useClimbLaterIntroTurn: (userId: string, onTurn: typeof takeTurn) => {
      takeTurn = onTurn;
      React.useEffect(() => watching(userId), [userId]);
    },
  },
  '../../hooks/use-current-user-id': { useStoredUserId: () => ({ userId: 'ana' }) },
  '../../lib/climb-later/climb-later-intro-state': introState,
  '../../lib/launch-prompts': { LAUNCH_PROMPT_ROUTES: new Set(), noteLaunchPrompt: () => {} },
  '../../providers/auth-provider': { useAuth: () => ({ isAuthenticated: true }) },
  './ClimbLaterIntroPrompt': {
    ClimbLaterIntroPrompt: ({ onGone }: { onGone: () => void }) => {
      closeSheet = onGone;
      return React.createElement('div', { role: 'dialog' });
    },
  },
}) as { ClimbLaterIntroGate: React.ComponentType };
const markSeen = introState.markClimbLaterIntroSeen as (userId: string) => void;
const noteUnseen = introState.noteClimbLaterIntroUnseen as (userId: string) => void;

beforeEach(() => {
  stored.clear();
  watching.mockClear();
  stopped.mockClear();
  app.profile = { id: 'ana', createdAt: '2025-01-01T00:00:00Z' };
  (introState.resetClimbLaterIntroStateForTests as () => void)();
});
afterEach(cleanup);

it('is over for the launch once it has been seen, compiled as the app ships it', () => {
  const view = render(React.createElement(ClimbLaterIntroGate));
  expect(watching).toHaveBeenCalledTimes(1);
  act(() => takeTurn({ kind: 'counted', climbs: 3 }));
  expect(view.queryByRole('dialog')).not.toBeNull();
  act(() => markSeen('ana'));
  // Seen, and still up: it is the climber who closes it.
  expect(view.queryByRole('dialog')).not.toBeNull();
  act(() => closeSheet());
  view.rerender(React.createElement(ClimbLaterIntroGate));
  expect(view.queryByRole('dialog')).toBeNull();
  expect(watching).toHaveBeenCalledTimes(1);
});

it('hears that the account is settled while it waits, with nothing else to render it again', () => {
  render(React.createElement(ClimbLaterIntroGate));
  expect(stopped).not.toHaveBeenCalled();
  act(() => markSeen('ana'));
  expect(stopped).toHaveBeenCalledTimes(1);
});

it('hears the second try fail, and gives up for the launch', () => {
  render(React.createElement(ClimbLaterIntroGate));
  act(() => noteUnseen('ana'));
  expect(stopped).not.toHaveBeenCalled();
  act(() => noteUnseen('ana'));
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(stored.size).toBe(0);
});

it('stops watching when an account turns out to be too new', () => {
  app.profile = { id: 'ana', createdAt: rule.CLIMB_LATER_INTRO_ACCOUNTS_BEFORE };
  render(React.createElement(ClimbLaterIntroGate));
  expect(watching).not.toHaveBeenCalled();
  expect(stored.get('ana')).toBe(rule.CLIMB_LATER_INTRO_ACCOUNTS_BEFORE);
});
