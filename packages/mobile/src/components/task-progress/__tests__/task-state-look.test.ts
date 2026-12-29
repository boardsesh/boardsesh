import { describe, expect, it } from 'vitest';
import {
  progressAccessibilityValue,
  TASK_ACTION_ICONS,
  taskStateLook,
  taskWaitingReason,
  WAITING_GLYPHS,
} from '../task-state-look';
import type { TaskLook, WaitingReason } from '@boardsesh/long-tasks';
import type { IconName } from '../../icon-map';

describe('taskStateLook', () => {
  it('gives every state that is not running a glyph of its own shape', () => {
    const states: TaskLook[] = ['queued', 'waiting', 'paused-system', 'paused-user', 'stopped', 'failed', 'done'];
    const glyphs = states.map((state) => taskStateLook(state).glyph);
    expect(new Set(glyphs).size).toBe(states.length);
    expect(glyphs).not.toContain(null);
    expect(taskStateLook('running').glyph).toBeNull();
  });

  it('gives every waiting reason its glyph', () => {
    // A `Record` over the union: a new reason fails to compile until it is listed here.
    const expected: Record<WaitingReason, IconName> = {
      wifi: 'offline.unavailable',
      signal: 'offline.unavailable',
      'climber-answer': 'help',
      server: 'server.unreachable',
      storage: 'storage',
      'ahead-in-line': 'clock',
      'app-open': 'clock',
    };
    expect(WAITING_GLYPHS).toEqual(expected);
    for (const [reason, glyph] of Object.entries(expected)) {
      // A place in line reads as queued, which already wears the clock.
      const look = reason === 'ahead-in-line' ? 'queued' : 'waiting';
      expect(taskStateLook(look, reason as WaitingReason)).toEqual({ tone: 'frozen', glyph });
    }
  });

  it('takes a reason from a waiting task only, and only a waiting look reads it', () => {
    expect(taskWaitingReason({ is: 'waiting', reason: 'climber-answer' })).toBe('climber-answer');
    expect(taskWaitingReason({ is: 'running' })).toBeUndefined();
    expect(taskStateLook('running', 'climber-answer').glyph).toBeNull();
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
