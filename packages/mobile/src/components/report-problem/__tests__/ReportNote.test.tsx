// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { ReportNote } from '../ReportNote';

function Note({ isNeeded, placeholder }: { isNeeded: boolean; placeholder?: string }) {
  const [note, setNote] = useState('');
  return <ReportNote note={note} onChange={setNote} isNeeded={isNeeded} placeholder={placeholder} />;
}
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const write = (value: string) => fireEvent.change(field(), { target: { value } });
const text = () => document.body.textContent ?? '';

afterEach(cleanup);

describe('the note of a report', () => {
  it('counts down to ten characters when it is needed, without the spaces around it', () => {
    render(<Note isNeeded />);
    expect(field().placeholder).toBe('Tell us what’s wrong (10 characters minimum)');
    expect(text()).toContain('10 more characters');
    write('  A door  ');
    expect(text()).toContain('4 more characters');
    write('A door code');
    expect(text()).not.toContain('more character');
  });

  it('asks for nothing when it is not', () => {
    render(<Note isNeeded={false} />);
    expect([field().placeholder, text()]).toEqual(['Anything else? (optional)', '']);
  });

  it('stops at what the server takes', () => {
    render(<Note isNeeded={false} />);
    write('a'.repeat(600));
    expect(field().value).toHaveLength(500);
  });

  it('can’t be changed while the report is on its way', () => {
    render(<ReportNote note="A door code" onChange={() => {}} isNeeded isLocked />);
    expect(field().disabled).toBe(true);
  });

  it('can ask in other words', () => {
    render(<Note isNeeded placeholder="Tell them what's wrong" />);
    expect(field().placeholder).toBe("Tell them what's wrong");
  });
});
