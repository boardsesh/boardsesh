import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import { moonBoardImportLeading, moonBoardImportTrailing } from '../moonboard-import-top-bar';
import type { MoonBoardImportStep } from '../../../lib/moonboard-import/moonboard-import-flow';

const t = ((key: string) => key) as unknown as TFunction<'settings'>;
const handlers = {
  busy: null,
  canConnect: true,
  onConnect: vi.fn(),
  onRequest: vi.fn(),
  onRetryLoad: vi.fn(),
  onClose: vi.fn(),
};

describe('MoonBoard import top bar', () => {
  it.each<[MoonBoardImportStep, string | undefined, boolean]>([
    ['connect', 'aurora.moonboard.logbookImport.connect', true],
    ['relink', 'aurora.moonboard.logbookImport.relink.submit', true],
    ['ready', 'aurora.moonboard.logbookImport.ready.request', true],
    ['in-progress', 'aurora.moonboard.logbookImport.done.close', false],
    ['done', 'aurora.moonboard.logbookImport.done.close', false],
    ['load-failed', 'aurora.moonboard.logbookImport.retry', false],
    ['closed', undefined, false],
    ['loading', undefined, false],
  ])('%s: one trailing action, %s', (step, label, prominent) => {
    const trailing = moonBoardImportTrailing(t, step, handlers);
    expect(trailing?.label).toBe(label);
    expect(Boolean(trailing?.prominent)).toBe(prominent);
  });

  it('runs the step’s own handler from the trailing slot', () => {
    moonBoardImportTrailing(t, 'connect', handlers)?.onPress();
    moonBoardImportTrailing(t, 'ready', handlers)?.onPress();
    moonBoardImportTrailing(t, 'done', handlers)?.onPress();
    moonBoardImportTrailing(t, 'load-failed', handlers)?.onPress();
    expect(handlers.onConnect).toHaveBeenCalledOnce();
    expect(handlers.onRequest).toHaveBeenCalledOnce();
    expect(handlers.onClose).toHaveBeenCalledOnce();
    expect(handlers.onRetryLoad).toHaveBeenCalledOnce();
  });

  it('waits for a typed login before Connect, and spins while it links', () => {
    expect(moonBoardImportTrailing(t, 'connect', { ...handlers, canConnect: false })?.disabled).toBe(true);
    expect(moonBoardImportTrailing(t, 'connect', { ...handlers, busy: 'link' })?.loading).toBe(true);
    expect(moonBoardImportTrailing(t, 'ready', { ...handlers, busy: 'unlink' })?.disabled).toBe(true);
  });

  it('declines the invite with Not now, and closes from Settings', () => {
    expect(moonBoardImportLeading(t, 'invite', 'connect', vi.fn())).toMatchObject({
      kind: 'cancel',
      label: 'aurora.moonboard.logbookImport.notNow',
    });
    expect(moonBoardImportLeading(t, 'settings', 'connect', vi.fn())?.kind).toBe('close');
    expect(moonBoardImportLeading(t, 'invite', 'closed', vi.fn())?.kind).toBe('close');
  });

  it('leaves the leading slot empty where Done is the way out', () => {
    expect(moonBoardImportLeading(t, 'settings', 'done', vi.fn())).toBeUndefined();
    expect(moonBoardImportLeading(t, 'invite', 'in-progress', vi.fn())).toBeUndefined();
  });
});
