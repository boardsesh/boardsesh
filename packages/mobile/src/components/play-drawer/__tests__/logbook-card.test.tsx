// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

const handed = vi.hoisted(() => ({
  card: null as Record<string, unknown> | null,
  body: null as Record<string, unknown> | null,
  logbook: null as Record<string, unknown> | null,
  offer: null as Record<string, unknown> | null,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../CollapsibleSection', () => ({
  CollapsibleSection: ({
    children,
    footer,
    ...card
  }: { children: ReactNode; footer?: ReactNode } & Record<string, unknown>) => {
    handed.card = card;
    return (
      <section>
        {children}
        <footer>{footer}</footer>
      </section>
    );
  },
}));
vi.mock('../logbook/DeferredLogbookBody', () => ({
  DeferredLogbookBody: ({ children, ...body }: { children: ReactNode } & Record<string, unknown>) => {
    handed.body = body;
    return children;
  },
}));
vi.mock('../LogbookSection', () => ({
  LogbookSection: (logbook: Record<string, unknown>) => {
    handed.logbook = logbook;
    return <div>logbook</div>;
  },
}));
vi.mock('../../attempts/AttemptEntry', () => ({
  ProjectEntry: ({ climbUuid }: { climbUuid: string }) => <div data-testid="project">{climbUuid}</div>,
}));
vi.mock('../../video-compare/CompareOffer', () => ({
  CompareOffer: ({ climb, ...offer }: { climb: Climb } & Record<string, unknown>) => {
    handed.offer = { climbUuid: climb.uuid, ...offer };
    return <div data-testid="compare-offer" />;
  },
}));

import { LogbookCard } from '../LogbookCard';

const climb = { uuid: 'climb-1', userAscents: 2, userAttempts: 5 } as Climb;
const cardActions = { onLogTry: () => {} } as never;
const onOpenFullLogbook = () => {};

const show = (over: { enabled?: boolean; isFirst?: boolean } = {}) =>
  render(
    <LogbookCard
      climb={climb}
      boardName="kilter"
      layoutId={1}
      sizeId={10}
      setIds="1,20"
      angle={40}
      isMirrored
      summary="40° · 2 sends"
      enabled={over.enabled ?? true}
      sectionsReady={false}
      isFirst={over.isFirst ?? true}
      onOpenFullLogbook={onOpenFullLogbook}
      cardActions={cardActions}
    />,
  );

describe('LogbookCard', () => {
  beforeEach(() => {
    handed.card = null;
    handed.body = null;
    handed.logbook = null;
    handed.offer = null;
  });
  afterEach(cleanup);

  it('starts open, keeps its line while open, and remembers when it is folded', () => {
    show();
    expect(handed.card).toMatchObject({
      summary: '40° · 2 sends',
      defaultExpanded: true,
      keepSummaryWhenExpanded: true,
      persistKey: 'logbook',
    });
  });

  it('hands the logbook the climb, its counts and what its buttons do', () => {
    show();
    expect(handed.logbook).toEqual({
      climbUuid: 'climb-1',
      boardName: 'kilter',
      layoutId: 1,
      angle: 40,
      isMirrored: true,
      userAscents: 2,
      userAttempts: 5,
      onOpenFullLogbook,
      cardActions,
    });
  });

  it('fills in on the first screen only as the first section of an open player', () => {
    show();
    expect(handed.body).toEqual({ climbUuid: 'climb-1', sectionsReady: false, peeksOntoFirstScreen: true });
    cleanup();
    show({ isFirst: false });
    expect(handed.body).toMatchObject({ peeksOntoFirstScreen: false });
    cleanup();
    show({ enabled: false });
    expect(handed.body).toMatchObject({ peeksOntoFirstScreen: false });
  });

  it('ends on the offer to compare videos, once the player is open', () => {
    show();
    expect(screen.getByTestId('project').textContent).toBe('climb-1');
    expect(screen.getByTestId('compare-offer').closest('footer')).not.toBeNull();
    // The whole board, so a video added from here is posted to the climb as it was shown.
    expect(handed.offer).toMatchObject({
      climbUuid: 'climb-1',
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      angle: 40,
      isMirrored: true,
    });
    cleanup();
    // A closed player asks for nothing, and the offer reads the logbook.
    show({ enabled: false });
    expect(screen.queryByTestId('project')).toBeNull();
    expect(screen.queryByTestId('compare-offer')).toBeNull();
  });
});
