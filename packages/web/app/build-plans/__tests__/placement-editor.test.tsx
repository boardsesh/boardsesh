import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import { act, render, screen, fireEvent } from '@testing-library/react';
import type { CncArtworkRules } from '@boardsesh/shared-schema';
import type { CncArtworkDraft } from '../configurator/configurator-state';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

/**
 * The editor as a buyer meets it: a wall with holes on it, a label they drag.
 *
 * The maths is covered in `geometry.test.ts` and `placement-reducer.test.ts`;
 * what is worth checking here is the wiring between them and the DOM — that the
 * layout response reaches the picture, that a pointer drag lands as millimetres
 * on the item, and that the same is reachable from a keyboard.
 */

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

const { readLayoutModel } = await import('../configurator/layout-model');
const PlacementEditor = (await import('../configurator/placement-editor/placement-editor')).default;

/** A two-panel wall, in the generator's own snake_case shape. */
const RAW_LAYOUT = {
  schema_version: 1,
  units: 'mm',
  wall: { width_mm: 2400, height_mm: 1200, kicker_height_mm: 0, grid_pitch_mm: 100 },
  panels: [
    { index: 0, id: 'R1C1', role: 'main', x_mm: 0, y_mm: 0, width_mm: 1200, height_mm: 1200 },
    { index: 1, id: 'R1C2', role: 'main', x_mm: 1200, y_mm: 0, width_mm: 1200, height_mm: 1200 },
  ],
  seams: [{ kind: 'vertical', x_mm: 1200, extent: [0, 1200], between: [0, 1] }],
  holes: [
    { panel_index: 0, set_id: 26, kind: 'tnut', x_mm: 300, y_mm: 300, diameter_mm: 12.5, keepout_radius_mm: 26 },
    { panel_index: 0, set_id: 20, kind: 'dual', x_mm: 900, y_mm: 900, diameter_mm: 13, keepout_radius_mm: 11 },
    { panel_index: 1, set_id: 26, kind: 'tnut', x_mm: 1500, y_mm: 300, diameter_mm: 12.5, keepout_radius_mm: 26 },
    // 10 mm inside panel 1, just across the seam from panel 0 — too far for a
    // 1x keep-out to reach, but within a cut-through's 1.5x one.
    { panel_index: 1, set_id: 26, kind: 'tnut', x_mm: 1210, y_mm: 600, diameter_mm: 12.5, keepout_radius_mm: 25 },
  ],
  keepout: {
    tnut_radius_mm: 6.25,
    led_radius_mm: 6.25,
    panel_edge_margin_mm: 15,
    seam_clearance_mm: 10,
    cut_through_multiplier: 1.5,
  },
};

const RULES: CncArtworkRules = {
  maxItems: 4,
  minWidthMm: 40,
  maxWidthMm: 1200,
  maxTextChars: 40,
  allowedKinds: ['text', 'svg'],
};

/** The canvas viewBox for this wall: the wall plus 120 mm of padding all round. */
const VIEW_BOX = { widthMm: 2640, heightMm: 1440, minXMm: -120, minYMm: -1320 };

/** Wall millimetres to the client coordinates a pointer event carries, at 1 px per mm. */
function clientFromWall(xMm: number, yMm: number): { clientX: number; clientY: number } {
  return { clientX: xMm - VIEW_BOX.minXMm, clientY: -yMm - VIEW_BOX.minYMm };
}

function item(): CncArtworkDraft {
  return {
    id: 'label-1',
    kind: 'text',
    assetId: null,
    text: 'BOARDSESH',
    font: 'liberation-sans',
    mode: 'engrave' as const,
    panelIndex: 0,
    xMm: 600,
    yMm: 600,
    widthMm: 100,
    rotationDeg: 0,
  };
}

/** The same label, but routed from a file the buyer uploaded. */
function assetItem(): CncArtworkDraft {
  return { ...item(), id: 'logo-1', kind: 'svg', assetId: 'asset-1', text: '' };
}

/**
 * Stand in for the browser's image decoder.
 *
 * jsdom never fetches an object URL, so without this the natural size never
 * arrives — which is worth testing on its own, and is the case the square
 * fallback exists for.
 */
function stubImageDecoder(widthPx: number, heightPx: number) {
  const pendingLoads: Array<() => void> = [];
  class StubImage {
    onload: (() => void) | null = null;
    naturalWidth = widthPx;
    naturalHeight = heightPx;
    set src(_url: string) {
      pendingLoads.push(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', StubImage);
  return async () => {
    // Keep decoding asynchronous so unmount cleanup can still cancel its load.
    await Promise.resolve();
    for (const completeLoad of pendingLoads.splice(0)) {
      completeLoad();
    }
  };
}

/** The two callbacks the editor reports through, typed so the props still check. */
type ChangeSpy = ReturnType<typeof vi.fn<(patch: Partial<Omit<CncArtworkDraft, 'id'>>) => void>>;
type CollisionSpy = ReturnType<typeof vi.fn<(hasCollisions: boolean) => void>>;

function renderEditor({
  item: draft = item(),
  previewUrl = null,
  onChange = vi.fn<(patch: Partial<Omit<CncArtworkDraft, 'id'>>) => void>(),
  onLocalCollisions = vi.fn<(hasCollisions: boolean) => void>(),
}: {
  item?: CncArtworkDraft;
  previewUrl?: string | null;
  onChange?: ChangeSpy;
  onLocalCollisions?: CollisionSpy;
} = {}) {
  const layout = readLayoutModel(RAW_LAYOUT);
  const view = render(
    <PlacementEditor
      item={draft}
      panels={layout.panels}
      panelRects={layout.panelRects}
      holes={layout.holes}
      holePanelIndex={layout.holePanelIndex}
      seams={layout.seams}
      keepout={layout.keepout}
      wall={layout.wall}
      rules={RULES}
      previewUrl={previewUrl}
      onChange={onChange}
      onLocalCollisions={onLocalCollisions}
    />,
  );
  return { ...view, onChange, onLocalCollisions };
}

/** The last placement the editor pushed up. */
function lastPlacement(onChange: ChangeSpy): Record<string, number> {
  const calls = onChange.mock.calls;
  return calls[calls.length - 1][0] as Record<string, number>;
}

beforeEach(() => {
  // jsdom lays nothing out, so the canvas would measure zero and every pointer
  // would land in the middle of the wall. Pinning the box to the viewBox makes
  // one CSS pixel one millimetre, which is what the maths above assumes.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: VIEW_BOX.widthMm,
    bottom: VIEW_BOX.heightMm,
    width: VIEW_BOX.widthMm,
    height: VIEW_BOX.heightMm,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the placement editor', () => {
  it('draws the wall it was given, with the holes of the selected panel', () => {
    const { container } = renderEditor();
    expect(screen.getByRole('application')).toBeDefined();
    // Two panels, and only panel 0's two holes: the other panel's grid is not
    // reachable from here and would only be noise.
    expect(container.querySelectorAll('rect').length).toBe(3);
    expect(screen.getAllByTestId('cnc-hole').length).toBe(2);
  });

  it('moves the label to where the pointer dragged it, in snapped millimetres', () => {
    const { onChange } = renderEditor();
    const art = screen.getByTestId('cnc-art');

    fireEvent.pointerDown(art, { pointerId: 1, ...clientFromWall(600, 600) });
    fireEvent.pointerMove(screen.getByRole('application'), { pointerId: 1, ...clientFromWall(803, 600) });
    fireEvent.pointerUp(screen.getByRole('application'), { pointerId: 1 });

    expect(lastPlacement(onChange)).toMatchObject({ panelIndex: 0, xMm: 800, yMm: 600 });
  });

  it('nudges with the arrow keys', () => {
    const { onChange } = renderEditor();
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowUp' });
    expect(lastPlacement(onChange)).toMatchObject({ xMm: 600, yMm: 610 });

    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowLeft', shiftKey: true });
    expect(lastPlacement(onChange)).toMatchObject({ xMm: 599, yMm: 610 });
  });

  it('reports a label dragged onto a hole, so checkout can stay shut', () => {
    const { onLocalCollisions } = renderEditor();
    expect(onLocalCollisions).toHaveBeenLastCalledWith(false);

    const art = screen.getByTestId('cnc-art');
    fireEvent.pointerDown(art, { pointerId: 1, ...clientFromWall(600, 600) });
    fireEvent.pointerMove(screen.getByRole('application'), { pointerId: 1, ...clientFromWall(300, 300) });

    expect(onLocalCollisions).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(/lands on 1 hole/)).toBeDefined();
  });

  it('keeps dragging when an unrelated pointer lifts mid-gesture', () => {
    const { onChange } = renderEditor();
    const art = screen.getByTestId('cnc-art');
    const surface = screen.getByRole('application');

    fireEvent.pointerDown(art, { pointerId: 1, ...clientFromWall(600, 600) });
    fireEvent.pointerMove(surface, { pointerId: 1, ...clientFromWall(700, 600) });
    expect(lastPlacement(onChange)).toMatchObject({ xMm: 700, yMm: 600 });

    // A second finger's pointerup (or pointercancel) must not end the drag it
    // never started — only the pointer the gesture actually captured can.
    fireEvent.pointerUp(surface, { pointerId: 2 });

    fireEvent.pointerMove(surface, { pointerId: 1, ...clientFromWall(803, 600) });
    fireEvent.pointerUp(surface, { pointerId: 1 });

    expect(lastPlacement(onChange)).toMatchObject({ panelIndex: 0, xMm: 800, yMm: 600 });
  });
});

describe('collisions across a seam', () => {
  it('flags a hole just inside the neighbouring panel once cut-through widens the keep-out', () => {
    // Right edge at 1180 mm, 15 mm inside panel 0's margin — but the hole 30 mm
    // away, in panel 1, has a keep-out that only reaches this far once scaled
    // by the cut-through multiplier. The generator checks every hole on the
    // wall for this, not just the selected panel's.
    const { onLocalCollisions } = renderEditor({
      item: { ...item(), mode: 'cut_through' as const, xMm: 1150, widthMm: 60 },
    });

    expect(onLocalCollisions).toHaveBeenLastCalledWith(true);
  });

  it('does not flag the same placement without the cut-through multiplier', () => {
    const { onLocalCollisions } = renderEditor({
      item: { ...item(), xMm: 1150, widthMm: 60 },
    });

    expect(onLocalCollisions).toHaveBeenLastCalledWith(false);
  });

  // A label as wide as the panel it sits on has no legal centre, so it is
  // parked in the middle and reaches both panel edges — which is the one way
  // artwork actually lands on a seam in this editor.
  const wallWideLabel = () => ({ ...item(), xMm: 600, yMm: 600, widthMm: 1200 });
  const SEAM_MESSAGE = 'It runs across a seam, so it would be cut in half.';

  it('still stops a cut-through that reaches a seam', () => {
    renderEditor({ item: { ...wallWideLabel(), mode: 'cut_through' as const } });

    expect(screen.getByText(SEAM_MESSAGE)).toBeDefined();
  });

  it('says nothing about the seam when the same shape is only engraved', () => {
    // An engraved or pocketed mark is clipped into both panels and cut on each,
    // so a word running over a joint is a wall with a word on it. Only a
    // cut-through, whose two halves would fall out of two sheets, is stopped.
    renderEditor({ item: wallWideLabel() });

    expect(screen.queryByText(SEAM_MESSAGE)).toBeNull();
  });
});

describe('an uploaded logo', () => {
  it("draws the buyer's own drawing on the wall, and drags like a label", async () => {
    const decodeImage = stubImageDecoder(400, 200);
    const { container, onChange } = renderEditor({ item: assetItem(), previewUrl: 'blob:logo' });

    const image = container.querySelector('image');
    expect(image?.getAttribute('href')).toBe('blob:logo');
    expect(image?.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    // No glyphs anywhere: neither the drawn label nor the hidden one it is
    // measured against belongs to an upload.
    expect(container.querySelector('text')).toBeNull();

    // The natural size lands and the rectangle takes its ratio: 100 mm wide at
    // 2:1 draws 50 mm tall, which is also the height the collision check uses.
    // Await the metrics update and its reducer reset before starting a drag.
    // The measured DOM height alone can appear before that reset has settled.
    await act(async () => {
      await decodeImage();
    });
    expect(Number(container.querySelector('image')?.getAttribute('height'))).toBeCloseTo(50);

    fireEvent.pointerDown(screen.getByTestId('cnc-art'), { pointerId: 1, ...clientFromWall(600, 600) });
    fireEvent.pointerMove(screen.getByRole('application'), { pointerId: 1, ...clientFromWall(803, 600) });
    fireEvent.pointerUp(screen.getByRole('application'), { pointerId: 1 });

    expect(lastPlacement(onChange)).toMatchObject({ panelIndex: 0, xMm: 800, yMm: 600 });
  });

  it('stays square until the image has been measured', () => {
    // Nothing decodes an object URL here, which is also the server's situation
    // and the reason the fallback has to be a shape somebody could live with.
    const { container } = renderEditor({ item: assetItem(), previewUrl: 'blob:logo' });
    expect(Number(container.querySelector('image')?.getAttribute('height'))).toBe(100);
  });

  it('keeps a restored upload draggable when its preview URL is gone', () => {
    const { container, onChange } = renderEditor({ item: assetItem(), previewUrl: null });
    // Nothing to draw, so it says what it is and stays square rather than
    // taking the shape of those words.
    expect(container.querySelector('image')).toBeNull();
    expect(screen.getByText('Your uploaded logo')).toBeDefined();
    expect(Number(container.querySelectorAll('rect')[2].getAttribute('height'))).toBe(100);

    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowUp' });
    expect(lastPlacement(onChange)).toMatchObject({ xMm: 600, yMm: 610 });
  });
});

it('draws the 13 mm OG foot center separately from its artwork clearance', () => {
  renderEditor();
  const footCenter = screen.getAllByTestId('cnc-bore').find((circle) => circle.getAttribute('data-kind') === 'dual');
  expect(footCenter?.getAttribute('r')).toBe('6.5');
  const footKeepout = screen.getAllByTestId('cnc-hole').find((circle) => circle.getAttribute('cx') === '900');
  expect(footKeepout?.getAttribute('r')).toBe('11');
});
