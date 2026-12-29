import { describe, expect, it } from 'vitest';
import { isIconAction, taskStateLook } from '../task-state-look';
import type { TaskState } from '../types';

describe('taskStateLook', () => {
  it('gives every state that is not running a glyph of its own shape', () => {
    const states: TaskState[] = ['queued', 'waiting', 'pausedUser', 'failed', 'done'];
    const glyphs = states.map((state) => taskStateLook(state).glyph);
    expect(new Set(glyphs).size).toBe(states.length);
    expect(glyphs).not.toContain(null);
    expect(taskStateLook('running').glyph).toBeNull();
  });

  it('keeps words on the actions that need them', () => {
    expect(isIconAction('stop')).toBe(true);
    expect(isIconAction('retry')).toBe(false);
    expect(isIconAction('clear')).toBe(false);
  });
});
