import { describe, expect, it } from 'vitest';
import type { RunPhase } from '../../import-pipeline/state';
import { wizardStep, type WizardStep } from '../wizard-step';

type Where = Parameters<typeof wizardStep>[0];
const run = (phase: RunPhase) => ({ phase });
const at = (over: Partial<Where>) => wizardStep({ run: null, isPicking: false, wanted: null, cards: 0, ...over });

describe('the screen of an import', () => {
  it.each<[string, Partial<Where>, WizardStep]>([
    ['the picker is open', { isPicking: true, run: run('ready'), wanted: 'done' }, 'pick'],
    ['videos come in', { run: run('copying') }, 'working'],
    ['the check of the endings reads', { run: run('checking'), cards: 3 }, 'working'],
    ['it waits for the logbook', { run: run('waiting'), cards: null }, 'working'],
    ['it ended with questions', { run: run('needs-look'), cards: 2 }, 'check'],
    ['it ended and the videos are being read', { run: run('needs-look'), cards: null }, 'working'],
    ['everything was filed', { run: run('ready') }, 'done'],
    ['it was stopped with some in', { run: run('stopped'), cards: 1 }, 'check'],
    ['nothing came in', { run: run('failed') }, 'working'],
    ['nothing came in, from its message', { run: run('failed'), wanted: 'done' }, 'working'],
  ])('when %s', (_, where, step) => {
    expect(at(where)).toBe(step);
  });

  it('stays with the questions whatever the run does next, and goes back to it when they are answered', () => {
    expect(at({ run: run('waiting'), wanted: 'check', cards: 2 })).toBe('check');
    expect(at({ run: run('checking'), wanted: 'check', cards: 2 })).toBe('check');
    expect(at({ run: run('checking'), wanted: 'check', cards: 0 })).toBe('working');
    expect(at({ run: run('ready'), wanted: 'check', cards: 0 })).toBe('done');
  });

  it('stays on the last page after Undo, and leaves it for an import that is at work', () => {
    expect(at({ run: run('needs-look'), wanted: 'done', cards: 2 })).toBe('done');
    expect(at({ run: run('waiting'), wanted: 'done', cards: 2 })).toBe('done');
    expect(at({ run: run('copying'), wanted: 'done' })).toBe('working');
  });

  it('stays on the last page of an import from before a restart when Undo brings its run back', () => {
    expect(at({ wanted: 'done', cards: null, isFromBefore: true })).toBe('done');
    expect(at({ run: run('matching'), wanted: 'done', isFromBefore: true })).toBe('done');
    expect(at({ run: run('needs-look'), wanted: 'check', cards: 1, isFromBefore: true })).toBe('check');
  });

  it('asks about videos of earlier imports without a run', () => {
    expect(at({ wanted: 'check', cards: null })).toBe('check');
    expect(at({ wanted: 'check', cards: 4 })).toBe('check');
    expect(at({ wanted: 'check', cards: 0 })).toBe('done');
  });
});
