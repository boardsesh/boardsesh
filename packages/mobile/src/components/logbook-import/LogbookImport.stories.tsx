import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import { useCallback, useRef, type ReactNode } from 'react';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { SignInError } from '../../lib/logbook-import/logbook-import-errors';
import {
  orderListRows,
  rowKeyForBrand,
  type ListRowKey,
  type LogbookImportBrand,
} from '../../lib/logbook-import/logbook-import-model';
import type { AuroraFileImportPhase } from '../../lib/logbook-import/use-aurora-file-import';
import { KilterForkPage } from './KilterForkPage';
import { LogbookFilePage } from './LogbookFilePage';
import { LogbookImportListPage, OtherBoardsPage } from './LogbookImportListPage';
import { LogbookSignInPage } from './LogbookSignInPage';
import { OnTheirWayPage } from './OnTheirWayPage';

const noop = () => {};
// A fixed clock so a countdown always reads the same.
const NOW = Date.UTC(2026, 11, 14, 12);

function importRow(boardType: string, state: LogbookImportStatus['state'], ticksAdded = 0): LogbookImportStatus {
  return {
    boardType,
    state,
    ticksAdded,
    startedAt: null,
    finishedAt: null,
    arrivalSeenAt: null,
  } as LogbookImportStatus;
}

const UNDER_WAY: LogbookImportStatus[] = [
  importRow('kilter', 'DONE', 214),
  importRow('moonboard', 'QUEUED'),
  importRow('tension', 'COPYING'),
  importRow('decoy', 'NEEDS_RELINK'),
];

/** Reports ready once every expected board has painted. */
function ArtGate({
  expected,
  controls,
  children,
}: {
  expected: readonly ListRowKey[];
  controls: StoryRenderControls;
  children: (onArtReady: (row: ListRowKey) => void) => ReactNode;
}) {
  const painted = useRef(new Set<ListRowKey>());
  const { onReady } = controls;
  const onArtReady = useCallback(
    (row: ListRowKey) => {
      painted.current.add(row);
      if (expected.every((key) => painted.current.has(key))) {
        onReady();
      }
    },
    [expected, onReady],
  );
  return children(onArtReady);
}

function listStory(imports: LogbookImportStatus[] | undefined, mainBoard: string | null) {
  const rows = orderListRows(mainBoard);
  return (controls: StoryRenderControls) => (
    <ArtGate expected={rows} controls={controls}>
      {(onArtReady) => (
        <LogbookImportListPage
          rows={rows}
          imports={imports}
          onPressRow={noop}
          onClose={noop}
          onArtReady={onArtReady}
          onArtError={controls.onError}
        />
      )}
    </ArtGate>
  );
}

function signInStory(brand: LogbookImportBrand, error: SignInError | null, identifier = '') {
  return (controls: StoryRenderControls) => (
    <ArtGate expected={[rowKeyForBrand(brand)]} controls={controls}>
      {(onArtReady) => (
        <LogbookSignInPage
          brand={brand}
          identifier={identifier}
          password={identifier ? 'secret-password' : ''}
          onChangeIdentifier={noop}
          onChangePassword={noop}
          busy={false}
          error={error}
          now={NOW}
          canSubmit={identifier.length > 0 && error === null}
          onSubmit={noop}
          onCancel={noop}
          onUseFile={noop}
          onArtReady={onArtReady}
          onArtError={controls.onError}
        />
      )}
    </ArtGate>
  );
}

function fileStory(phase: AuroraFileImportPhase, askForFile = true) {
  return () => (
    <LogbookFilePage
      brand="kilter"
      phase={phase}
      onAskForFile={askForFile ? noop : undefined}
      onPickFile={noop}
      onImport={noop}
      onBack={noop}
      onDone={noop}
    />
  );
}

function onTheirWayStory(brand: 'tension' | 'moonboard') {
  return (controls: StoryRenderControls) => (
    <ArtGate expected={[brand]} controls={controls}>
      {(onArtReady) => (
        <OnTheirWayPage
          brand={brand}
          pill={brand === 'moonboard' ? { kind: 'queued' } : { kind: 'copying' }}
          notify="off"
          onNotifyChange={noop}
          onAddAnother={noop}
          onDone={noop}
          onArtReady={onArtReady}
          onArtError={controls.onError}
        />
      )}
    </ArtGate>
  );
}

const PREVIEW: AuroraFileImportPhase = {
  kind: 'preview',
  preview: { ascents: 186, attempts: 412, circuits: 3, climbs: 2, username: 'climber' },
  warning: null,
};

export default {
  title: 'Logbook import / Bring your logbook',
  stories: {
    listFresh: {
      name: 'List, nothing started',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: listStory(undefined, 'tension'),
    },
    listStatus: {
      name: 'List, copies under way',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: listStory(UNDER_WAY, 'kilter'),
    },
    otherBoards: {
      name: 'Other Aurora boards',
      layout: 'fullscreen',
      render: () => <OtherBoardsPage imports={[importRow('decoy', 'DONE', 37)]} onPressBrand={noop} onBack={noop} />,
    },
    kilterFork: {
      name: 'Kilter, which app',
      layout: 'fullscreen',
      render: () => <KilterForkPage onEmail={noop} onUsername={noop} onBack={noop} />,
    },
    signInTension: {
      name: 'Sign in, Tension',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: signInStory('tension', null),
    },
    signInWrongLogin: {
      name: 'Sign in, email where a username goes',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: signInStory('tension', { kind: 'wrong-login', hint: 'username-not-email' }, 'me@example.com'),
    },
    signInRateLimited: {
      name: 'Sign in, too many tries',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: signInStory('kilter', { kind: 'rate-limited', retryAt: NOW + 42_000 }, 'me@example.com'),
    },
    signInMoonBoardNotOpen: {
      name: 'Sign in, MoonBoard not switched on',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: signInStory('moonboard', { kind: 'not-open' }, 'climber'),
    },
    signInKilterNotAllowed: {
      name: 'Sign in, Kilter closed, file offered',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: signInStory('kilter', { kind: 'kilter-not-allowed' }, 'me@example.com'),
    },
    fileIdle: { name: 'File, ask Aurora', layout: 'fullscreen', render: fileStory({ kind: 'idle' }) },
    filePreview: { name: 'File, ready to import', layout: 'fullscreen', render: fileStory(PREVIEW) },
    fileImporting: {
      name: 'File, importing',
      layout: 'fullscreen',
      render: fileStory({ kind: 'importing', stepLabel: 'Importing ascents' }),
    },
    fileComplete: {
      name: 'File, done',
      layout: 'fullscreen',
      render: fileStory({ kind: 'complete', imported: 603, partial: false }),
    },
    fileError: {
      name: 'File, unreadable',
      layout: 'fullscreen',
      render: fileStory({ kind: 'error', message: 'That file is not an Aurora export.' }),
    },
    onTheirWayTension: {
      name: 'On their way, Tension',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: onTheirWayStory('tension'),
    },
    onTheirWayMoonBoard: {
      name: 'On their way, MoonBoard',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: onTheirWayStory('moonboard'),
    },
  },
} satisfies StoryModule;
