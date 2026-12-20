import { afterEach, expect, it } from 'vitest';
import type { SyncProgress } from '@boardsesh/offline-sync';
import { createSyncDiagnostics } from '../sync-diagnostics';
import { getDiagnosticSnapshot, setDiagnosticSink, type DiagnosticBreadcrumb } from '../../lib/mobile-diagnostics';

afterEach(() => setDiagnosticSink(undefined));

it('records phases and snapshot stages, not per-row or per-byte progress', () => {
  const emitted: DiagnosticBreadcrumb[] = [];
  setDiagnosticSink((_snapshot, breadcrumb) => {
    if (breadcrumb) {
      emitted.push(breadcrumb);
    }
  });
  const cycle = createSyncDiagnostics('test.sync');
  cycle.begin();
  for (let count = 0; count < 1000; count++) {
    cycle.progress({
      phase: 'bootstrap',
      currentTable: 'kilter:8:25',
      documentsProcessed: count,
      snapshot: {
        scopeKey: 'kilter:8:25',
        stage: 'download',
        fraction: count / 1000,
        wireBytes: 1000,
        wireBytesDone: count,
      },
    });
  }
  cycle.progress({
    phase: 'bootstrap',
    currentTable: 'kilter:8:25',
    documentsProcessed: 1000,
    snapshot: { scopeKey: 'kilter:8:25', stage: 'import', fraction: null, wireBytes: 1000, wireBytesDone: 1000 },
  });
  cycle.progress({ phase: 'deletions', currentTable: null, documentsProcessed: 1000 });
  cycle.progress({ phase: 'idle', currentTable: null, documentsProcessed: 1000 });
  expect(emitted.map((breadcrumb) => breadcrumb.message)).toEqual([
    'test.sync.begin',
    'test.sync.outbox',
    'test.sync.snapshot_download',
    'test.sync.snapshot_import',
    'test.sync.deletions',
    'test.sync.finish',
  ]);
  expect(getDiagnosticSnapshot().completed.data?.outcome).toBe('success');
});

it.each([
  [{ failed: true }, 'failure'],
  [{ interrupted: true }, 'cancelled'],
] as const)('classifies terminal idle %j as %s', (attributes, outcome) => {
  const cycle = createSyncDiagnostics('test.sync');
  cycle.begin();
  cycle.progress({ phase: 'idle', currentTable: null, documentsProcessed: 0, ...attributes });
  cycle.complete();
  expect(getDiagnosticSnapshot().completed.data?.outcome).toBe(outcome);
});

it('cancels cleanup and ignores late callbacks or starts', () => {
  const cycle = createSyncDiagnostics('test.sync');
  cycle.begin();
  cycle.dispose();
  const snapshot = getDiagnosticSnapshot();
  cycle.progress({ phase: 'user_data', currentTable: null, documentsProcessed: 1 });
  cycle.progress({ phase: 'idle', currentTable: null, documentsProcessed: 1 });
  cycle.begin();
  expect(getDiagnosticSnapshot()).toEqual(snapshot);
  expect(snapshot.completed.data?.outcome).toBe('cancelled');
});

it('finishes a drain failure before any pull frame and keeps the error payload private', () => {
  const cycle = createSyncDiagnostics('test.sync');
  cycle.begin();
  cycle.error(new Error('secret server response'));
  cycle.progress({ phase: 'idle', currentTable: null, documentsProcessed: 0, failed: true } satisfies SyncProgress);
  expect(getDiagnosticSnapshot().completed.data?.outcome).toBe('failure');
  expect(JSON.stringify(getDiagnosticSnapshot())).not.toContain('secret server response');
});

it('publishes each paired download and snapshot transition once per board', () => {
  const transitions: string[] = [];
  setDiagnosticSink((_snapshot, breadcrumb) => {
    if (breadcrumb) {
      transitions.push(breadcrumb.message);
    }
  });
  const cycle = createSyncDiagnostics('test.paired');
  cycle.begin();
  for (const scopeKey of ['kilter:1:10', 'kilter:1:11']) {
    const progress = { phase: 'bootstrap' as const, currentTable: scopeKey, documentsProcessed: 0 };
    for (const [phase, stage] of [
      ['downloading', 'download'],
      ['unpacking', 'import'],
    ] as const) {
      for (let count = 0; count < 50; count++) {
        const counters = { scopeKey, fraction: count / 50, wireBytes: 1000, wireBytesDone: count * 20 };
        // The pull client emits the weighted progress bar first, then the snapshot.
        cycle.progress({ ...progress, download: { ...counters, phase, queuedScopes: 0 } });
        cycle.progress({ ...progress, snapshot: { ...counters, stage } });
      }
    }
  }
  cycle.progress({ phase: 'idle', currentTable: null, documentsProcessed: 100 });
  expect(transitions).toEqual([
    'test.paired.begin',
    'test.paired.outbox',
    'test.paired.snapshot_download',
    'test.paired.snapshot_import',
    'test.paired.snapshot_download',
    'test.paired.snapshot_import',
    'test.paired.finish',
  ]);
});

it('keeps a same-stage board change and records the paged fallback once', () => {
  const transitions: [string, unknown][] = [];
  setDiagnosticSink((_snapshot, breadcrumb) => {
    if (breadcrumb) {
      transitions.push([breadcrumb.message, breadcrumb.data.downloadScope]);
    }
  });
  const cycle = createSyncDiagnostics('test.fallback');
  cycle.begin();
  const counters = { fraction: null, wireBytes: null, wireBytesDone: null };
  for (const scopeKey of ['kilter:1:10', 'kilter:1:11']) {
    cycle.progress({
      phase: 'bootstrap',
      currentTable: scopeKey,
      documentsProcessed: 0,
      snapshot: { ...counters, scopeKey, stage: 'download' },
    });
  }
  const scopeKey = 'kilter:1:11';
  for (const rowsProcessed of [0, 100, 200]) {
    cycle.progress({
      phase: 'bootstrap',
      currentTable: scopeKey,
      documentsProcessed: rowsProcessed,
      download: { ...counters, scopeKey, phase: 'downloading', queuedScopes: 0, rowsProcessed },
    });
    cycle.progress({
      phase: 'board_data',
      currentTable: 'board_climbs:' + scopeKey,
      documentsProcessed: rowsProcessed,
    });
  }
  cycle.complete();
  expect(transitions.slice(2, -1)).toEqual([
    ['test.fallback.snapshot_download', 'kilter:1:10'],
    ['test.fallback.snapshot_download', 'kilter:1:11'],
    ['test.fallback.board_data', 'kilter:1:11'],
  ]);
});
