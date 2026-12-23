import { describe, expect, it } from 'vite-plus/test';
import { deriveGymRowModel, type GymModelContext } from '@boardsesh/gym-finder';
import { isPlainClick, rowViewProps } from '../finder-render';
import { finderBoard, finderGym, translateEnUs } from './finder-fixtures';

const context: GymModelContext = {
  origin: null,
  units: 'metric',
  locale: 'en-GB',
  backendOrigin: 'https://api.example.test',
};

describe('rowViewProps', () => {
  it('links the row to the gym page and keeps the board letters', () => {
    const props = rowViewProps(deriveGymRowModel(finderGym('the-arch'), context), translateEnUs);
    expect(props.href).toBe('/gym/the-arch');
    expect(props.letters).toBe('K');
    expect(props.logoUrl).toBeNull();
  });

  it('resolves a snapshot logo against the backend origin', () => {
    const gym = finderGym('the-arch', { logoPath: '/static/gym-logos/the-arch.webp' });
    const props = rowViewProps(deriveGymRowModel(gym, context), translateEnUs);
    expect(props.logoUrl).toBe('https://api.example.test/static/gym-logos/the-arch.webp');
  });

  it('shows no distance without a location or a searched place', () => {
    const props = rowViewProps(deriveGymRowModel(finderGym('the-arch'), context), translateEnUs);
    expect(props.distance).toBeNull();
  });

  it('shows a distance from the origin when there is one', () => {
    const props = rowViewProps(
      deriveGymRowModel(finderGym('the-arch'), { ...context, origin: { lat: 51.5, lng: -0.12 } }),
      translateEnUs,
    );
    expect(props.distance).toMatch(/km/);
  });

  it('says an unconfirmed setup out loud and never shows an angle', () => {
    const props = rowViewProps(deriveGymRowModel(finderGym('the-arch'), context), translateEnUs);
    expect(props.lines).toEqual(['Kilter · setup not confirmed']);
    expect(props.lines.join(' ')).not.toMatch(/°/);
  });

  it('folds boards past the row limit into a count line', () => {
    const boards = ['kilter', 'tension', 'moonboard', 'kilter'].map((type) => finderBoard(type));
    const props = rowViewProps(deriveGymRowModel(finderGym('big-wall', { boards }), context), translateEnUs);
    expect(props.lines.at(-1)).toMatch(/more board/);
  });

  it('carries the run-by-gym footer', () => {
    const props = rowViewProps(deriveGymRowModel(finderGym('the-arch', { runByGym: true }), context), translateEnUs);
    expect(props.footer).toContain('Run by the gym');
  });
});

describe('isPlainClick', () => {
  const click = (overrides: Partial<React.MouseEvent>) =>
    ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, button: 0, ...overrides }) as React.MouseEvent;

  it('handles a plain left click in place', () => {
    expect(isPlainClick(click({}))).toBe(true);
  });

  it('leaves new-tab and new-window clicks to the browser', () => {
    expect(isPlainClick(click({ metaKey: true }))).toBe(false);
    expect(isPlainClick(click({ ctrlKey: true }))).toBe(false);
    expect(isPlainClick(click({ shiftKey: true }))).toBe(false);
    expect(isPlainClick(click({ button: 1 }))).toBe(false);
  });
});
