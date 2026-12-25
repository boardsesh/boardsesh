import { describe, expect, it } from 'vite-plus/test';
import { clipForMessage } from '../clip-for-message';

describe('clipForMessage', () => {
  it('repeats a short text as it was sent', () => {
    expect(clipForMessage('kilter')).toBe('kilter');
    expect(clipForMessage('8f14e45f-ceea-467f-9575-11c1a3a1b0c2')).toBe('8f14e45f-ceea-467f-9575-11c1a3a1b0c2');
    expect(clipForMessage('')).toBe('');
  });

  it('keeps the start of a long text and shows that it was cut', () => {
    expect(clipForMessage('n'.repeat(64))).toBe('n'.repeat(64));
    expect(clipForMessage('n'.repeat(65))).toBe(`${'n'.repeat(64)}…`);
    expect(clipForMessage('a long board name', 6)).toBe('a long…');
  });

  it('puts a text with line breaks, tabs and control characters on one line', () => {
    expect(clipForMessage('kilter\nboard')).toBe('kilter board');
    expect(clipForMessage('kilter\r\n\t board')).toBe('kilter board');
    expect(clipForMessage('kilter\u2028board')).toBe('kilter board');
    expect(clipForMessage('kilter\u0001board')).toBe('kilter board');
  });

  it('keeps an emoji whole or leaves it out', () => {
    expect(clipForMessage('a wall 🧗 with a view', 9)).toBe('a wall 🧗…');
    expect(clipForMessage('a wall 🧗 with a view', 8)).toBe('a wall …');
  });
});
