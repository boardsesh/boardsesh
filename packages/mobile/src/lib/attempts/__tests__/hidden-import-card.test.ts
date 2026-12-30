import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  run: null as { id: string; picked: number } | null,
  heard: new Set<() => void>(),
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.disk.get(key),
    set: (key: string, saved: string) => void phone.disk.set(key, saved),
    remove: (key: string) => phone.disk.delete(key),
  }),
}));
vi.mock('../import-pipeline/pipeline', () => ({
  importPipeline: {
    snapshot: () => phone.run,
    subscribe: (listener: () => void) => {
      phone.heard.add(listener);
      return () => phone.heard.delete(listener);
    },
  },
}));

type Job = import('../import-job-state').ImportJob;
type Library = import('../use-archive').Archive;

/** The app after a start, with what the phone kept. */
async function launch() {
  vi.resetModules();
  phone.heard.clear();
  const { hiddenImportCard, isCardHidden } = await import('../hidden-import-card');
  const { followNewImports } = await import('../follow-new-imports');
  const { showImport } = await import('../import-job-state');
  return {
    card: hiddenImportCard,
    follow: (library = 'mine') => followNewImports({ key: library } as Library),
    isHidden: (runId: string | null, library = 'mine') => isCardHidden(hiddenImportCard.of(library), runId),
    job: showImport,
  };
}
const runIs = (run: typeof phone.run) => {
  phone.run = run;
  phone.heard.forEach((listener) => listener());
};

beforeEach(() => {
  phone.disk.clear();
  phone.run = null;
});

describe('the ✕ of the import card', () => {
  it('holds for that import, also after a restart, when it is not known any more', async () => {
    const before = await launch();
    expect(before.isHidden(null)).toBe(false);
    before.card.hide('mine', 'one');
    expect([before.isHidden('one'), before.isHidden('two')]).toEqual([true, false]);
    const { isHidden } = await launch();
    expect([isHidden(null), isHidden('one'), isHidden(null, 'theirs')]).toEqual([true, true, false]);
  });

  it('is over with the next import, also when Home was never opened for that', async () => {
    phone.run = { id: 'one', picked: 3 };
    const { card, follow } = await launch();
    card.hide('mine', 'one');
    follow();
    runIs({ id: 'two', picked: 0 });
    expect(card.of('mine')).not.toBeNull();
    // They backed out of the picker.
    runIs({ id: 'one', picked: 3 });
    expect(card.of('mine')).not.toBeNull();
    runIs({ id: 'two', picked: 1 });
    phone.run = null;
    expect((await launch()).isHidden(null)).toBe(false);
  });

  it('is over with an import of the review, and not with its Try again', async () => {
    const { card, follow, isHidden, job } = await launch();
    const archive = { key: 'mine' } as Library;
    const leave = (await import('../follow-new-imports')).followNewImports(archive);
    follow('theirs');
    const at = (phase: Job['phase'], extra: Partial<Job> = {}) =>
      job({ archive, phase, total: 2, landed: [], repeats: 0, slots: [], ...extra } as Job);
    at('importing');
    at('done');
    card.hide('mine', null);
    at('importing');
    expect(isHidden(null)).toBe(true);
    job(null);
    at('importing', { owner: { run: Symbol('run') } });
    expect(isHidden(null)).toBe(true);
    job(null);
    at('choosing');
    expect(isHidden(null)).toBe(true);
    at('importing');
    expect(isHidden(null)).toBe(false);
    leave();
  });

  it('is forgotten with the account', async () => {
    const { card, isHidden } = await launch();
    card.hide('mine', null);
    card.forget();
    expect([isHidden(null), phone.disk.size]).toEqual([false, 0]);
  });

  it('shows the card when what was kept can not be read', async () => {
    phone.disk.set('hidden', '{');
    expect((await launch()).isHidden(null)).toBe(false);
  });
});
