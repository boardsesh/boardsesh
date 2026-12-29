import { describe, expect, it } from 'vitest';
import { progressAccessibilityValue, TASK_ACTION_ICONS, taskStateLook } from '../task-state-look';
import type { TaskLook } from '@boardsesh/long-tasks';

describe('taskStateLook', () => {
  it('gives every state that is not running a glyph of its own shape', () => {
    const states: TaskLook[] = ['queued', 'waiting', 'paused-system', 'paused-user', 'stopped', 'failed', 'done'];
    const glyphs = states.map((state) => taskStateLook(state).glyph);
    expect(new Set(glyphs).size).toBe(states.length);
    expect(glyphs).not.toContain(null);
    expect(taskStateLook('running').glyph).toBeNull();
  });

  it('gives every action a glyph, so each trailing slot is one button', () => {
    expect(TASK_ACTION_ICONS).toEqual({
      stop: 'stop.fill',
      pause: 'pause',
      resume: 'play.fill',
      retry: 'refresh',
      clear: 'close',
    });
  });

  it('speaks a percent only when there is one', () => {
    expect(progressAccessibilityValue(0.6, '2 of 3')).toEqual({ min: 0, max: 100, now: 60, text: '2 of 3' });
    expect(progressAccessibilityValue(null, '3 ahead of you')).toEqual({ text: '3 ahead of you' });
    expect(progressAccessibilityValue(1.4, undefined)).toEqual({ min: 0, max: 100, now: 100, text: undefined });
  });
});
