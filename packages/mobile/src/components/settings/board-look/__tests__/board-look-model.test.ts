import { describe, expect, it, vi } from 'vitest';
import { buildBoardLookModel, type BoardLookModelInput } from '../board-look-model';
import type { MoreNavRow, MoreSection } from '../../../MoreForm.types';
import type { BoardLookSuggestion } from '../../../../lib/board-render/board-look-suggestions';

// Stand-ins for the lighting half; its own builder is covered in board-lighting-model.test.ts.
const LIGHTING_SECTIONS: MoreSection[] = [
  { key: 'lighting', title: 'Board lighting', rows: [] },
  { key: 'bluetooth', title: 'Bluetooth', rows: [] },
];

function makeInput(overrides: Partial<BoardLookModelInput> = {}): BoardLookModelInput {
  return {
    carousel: 'CAROUSEL',
    carouselHeight: 240,
    matchingOptionId: 'aura',
    currentLookLabel: 'Boardsesh',
    overriddenCount: 0,
    boardseshRendererAvailable: true,
    requestedMode: 'aura',
    // Echo the key plus any interpolation, so a test can assert WHICH string was
    // chosen and what was substituted into it without a real catalog.
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
    onOpenCustomLook: vi.fn(),
    onOpenAccessibility: vi.fn(),
    suggestion: null,
    onApplySuggestion: vi.fn(),
    onDismissSuggestion: vi.fn(),
    sprayWalls: null,
    moonboardGridLabels: null,
    gpuAcceleration: null,
    gymArrival: null,
    lightingSections: LIGHTING_SECTIONS,
    ...overrides,
  };
}

function sectionKeys(input: BoardLookModelInput): string[] {
  return buildBoardLookModel(input).sections.map((section) => section.key);
}

function navRow(input: BoardLookModelInput, key: string): MoreNavRow {
  const row = buildBoardLookModel(input)
    .sections.flatMap((section) => section.rows)
    .find((candidate) => candidate.key === key);
  if (!row || row.kind !== 'nav') {
    throw new Error(`no nav row ${key}`);
  }
  return row;
}

describe('buildBoardLookModel — what the screen leads with', () => {
  it('puts the presets rail first, then the two destinations, then lighting and Bluetooth', () => {
    expect(sectionKeys(makeInput())).toEqual(['presets', 'destinations', 'lighting', 'bluetooth']);
  });

  // The player's preview-first card sends a climber here for the keep-lighting
  // choice, and a SwiftUI Form can't scroll to a section, so the group leads.
  it('leads with lighting and Bluetooth when opened for them, the looks after', () => {
    expect(sectionKeys(makeInput({ leadWithLighting: true }))).toEqual([
      'lighting',
      'bluetooth',
      'presets',
      'destinations',
    ]);
  });

  it('drops the rail entirely when there is no board to draw', () => {
    expect(sectionKeys(makeInput({ carousel: null }))).toEqual(['destinations', 'lighting', 'bluetooth']);
  });

  it('has no reset of its own: each leaf resets what it shows', () => {
    const keys = buildBoardLookModel(makeInput()).sections.flatMap((section) => section.rows.map((row) => row.key));
    expect(keys).not.toContain('resetBoardLook');
  });

  it('hosts the rail full-bleed at the height it was given', () => {
    const row = buildBoardLookModel(makeInput()).sections[0].rows[0];
    expect(row.kind).toBe('custom');
    if (row.kind !== 'custom') {
      return;
    }
    expect(row.height).toBe(240);
    expect(row.fullBleed).toBe(true);
  });
});

describe('buildBoardLookModel — the "update the app" banner', () => {
  it('appears only when they have asked for the look this build cannot draw', () => {
    expect(sectionKeys(makeInput({ boardseshRendererAvailable: false, requestedMode: 'aura' }))).toContain(
      'rendererUnavailable',
    );
  });

  it('stays quiet for a climber on Classic, who is not missing anything', () => {
    expect(sectionKeys(makeInput({ boardseshRendererAvailable: false, requestedMode: 'classic' }))).not.toContain(
      'rendererUnavailable',
    );
  });

  it('stays quiet while the capability probe has not answered yet', () => {
    expect(sectionKeys(makeInput({ boardseshRendererAvailable: null }))).not.toContain('rendererUnavailable');
  });
});

describe('buildBoardLookModel — what the nav rows say is behind them', () => {
  it('names the look you are currently on', () => {
    expect(navRow(makeInput({ currentLookLabel: 'Bold' }), 'customLook').subtitle).toContain('"look":"Bold"');
  });

  it('says the tuning is yours once you are off every preset', () => {
    expect(navRow(makeInput({ matchingOptionId: 'custom' }), 'customLook').subtitle).toBe(
      'mobile.settings.boardLook.customLook.rowSubtitleCustom',
    );
  });

  it('names the hold-marker leaf after what it holds', () => {
    expect(navRow(makeInput(), 'accessibility').label).toBe('mobile.settings.boardLook.accessibility.pageTitle');
  });

  it('reports default markers when nothing has been customised', () => {
    expect(navRow(makeInput(), 'accessibility').subtitle).toBe(
      'mobile.settings.boardLook.accessibility.rowSubtitleDefault',
    );
  });

  it('counts the customised markers when some have moved', () => {
    expect(navRow(makeInput({ overriddenCount: 3 }), 'accessibility').subtitle).toContain('"count":3');
  });
});

describe('buildBoardLookModel — spray walls', () => {
  it('leaves the section out for a climber without spray walls', () => {
    expect(sectionKeys(makeInput())).not.toContain('sprayWalls');
  });

  it('sits between the destinations and the lighting, and flips the setting', () => {
    const onUseOwnLookChange = vi.fn();
    const input = makeInput({ sprayWalls: { useOwnLook: false, onUseOwnLookChange } });
    expect(sectionKeys(input)).toEqual(['presets', 'destinations', 'sprayWalls', 'lighting', 'bluetooth']);

    const section = buildBoardLookModel(input).sections.find((candidate) => candidate.key === 'sprayWalls');
    expect(section?.footer).toBe('mobile.settings.boardLook.sprayWalls.footer');
    const row = section?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('no spray walls toggle');
    }
    expect(row.value).toBe(false);
    row.onValueChange(true);
    expect(onUseOwnLookChange).toHaveBeenCalledWith(true);
  });
});

describe('buildBoardLookModel — MoonBoard grid letters and numbers', () => {
  it('leaves the section out when the active board is not a MoonBoard', () => {
    expect(sectionKeys(makeInput())).not.toContain('moonboard');
  });

  it('sits after the spray walls and before the lighting, and flips the setting', () => {
    const onChange = vi.fn();
    const input = makeInput({
      sprayWalls: { useOwnLook: false, onUseOwnLookChange: vi.fn() },
      moonboardGridLabels: { enabled: true, onChange },
    });
    expect(sectionKeys(input)).toEqual(['presets', 'destinations', 'sprayWalls', 'moonboard', 'lighting', 'bluetooth']);

    const section = buildBoardLookModel(input).sections.find((candidate) => candidate.key === 'moonboard');
    expect(section?.title).toBe('mobile.settings.boardLook.moonboard.title');
    expect(section?.footer).toBe('mobile.settings.boardLook.moonboard.footer');
    const row = section?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('no MoonBoard grid labels toggle');
    }
    expect(row.key).toBe('moonboardGridLabels');
    expect(row.label).toBe('mobile.settings.boardLook.moonboard.gridLabels');
    expect(row.value).toBe(true);
    row.onValueChange(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe('buildBoardLookModel — GPU acceleration', () => {
  it('leaves the row out when the switch would do nothing', () => {
    expect(sectionKeys(makeInput())).not.toContain('gpuAcceleration');
  });

  it('sits after the MoonBoard section and before the lighting, and flips the setting', () => {
    const onChange = vi.fn();
    const input = makeInput({
      moonboardGridLabels: { enabled: true, onChange: vi.fn() },
      gpuAcceleration: { enabled: true, onChange },
    });
    expect(sectionKeys(input)).toEqual([
      'presets',
      'destinations',
      'moonboard',
      'gpuAcceleration',
      'lighting',
      'bluetooth',
    ]);

    const row = buildBoardLookModel(input).sections.find((candidate) => candidate.key === 'gpuAcceleration')?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('no GPU acceleration toggle');
    }
    expect(row.label).toBe('mobile.settings.boardLook.gpuAcceleration.title');
    expect(row.subtitle).toBe('mobile.settings.boardLook.gpuAcceleration.description');
    expect(row.value).toBe(true);
    row.onValueChange(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe('buildBoardLookModel — switching boards at another gym', () => {
  it('has no row where gym arrival is off', () => {
    expect(sectionKeys(makeInput())).not.toContain('gymArrival');
  });

  it('sits before the lighting, says what off leaves, and flips the setting', () => {
    const onChange = vi.fn();
    const input = makeInput({
      gpuAcceleration: { enabled: true, onChange: vi.fn() },
      gymArrival: { enabled: true, onChange },
    });
    expect(sectionKeys(input).slice(-4)).toEqual(['gpuAcceleration', 'gymArrival', 'lighting', 'bluetooth']);
    const section = buildBoardLookModel(input).sections.find(({ key }) => key === 'gymArrival');
    expect(section?.footer).toBe('mobile.settings.boardLook.gymArrival.footer');
    const row = section?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('no gym arrival toggle');
    }
    expect(row).toMatchObject({ key: 'switchBoardsAtGyms', value: true });
    row.onValueChange(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe('buildBoardLookModel — a suggestion from the phone', () => {
  const GRAYSCALE: BoardLookSuggestion = {
    id: 'grayscale',
    titleI18nKey: 'suggestion.grayscale.title',
    bodyI18nKey: 'suggestion.grayscale.body',
    applyI18nKey: 'suggestion.grayscale.apply',
  };

  it('says nothing at all when the phone agrees with the board look', () => {
    expect(sectionKeys(makeInput())).not.toContain('suggestion');
  });

  it('sits above the rail it is pointing at', () => {
    expect(sectionKeys(makeInput({ suggestion: GRAYSCALE }))).toEqual([
      'suggestion',
      'presets',
      'destinations',
      'lighting',
      'bluetooth',
    ]);
  });

  it('offers one tap to accept and one to decline, and writes nothing by itself', () => {
    const onApplySuggestion = vi.fn();
    const onDismissSuggestion = vi.fn();
    const rows = buildBoardLookModel(makeInput({ suggestion: GRAYSCALE, onApplySuggestion, onDismissSuggestion }))
      .sections[0].rows;

    // Building the model must not have decided anything on the climber's behalf.
    expect(onApplySuggestion).not.toHaveBeenCalled();
    expect(onDismissSuggestion).not.toHaveBeenCalled();

    const apply = rows.find((row) => row.key === 'suggestionApply');
    const dismiss = rows.find((row) => row.key === 'suggestionDismiss');
    if (apply?.kind !== 'button' || dismiss?.kind !== 'button') {
      throw new Error('missing buttons');
    }

    apply.onPress();
    expect(onApplySuggestion).toHaveBeenCalledTimes(1);
    dismiss.onPress();
    expect(onDismissSuggestion).toHaveBeenCalledTimes(1);
  });

  it('names the setting it noticed, so the offer reads as informed rather than random', () => {
    const info = buildBoardLookModel(makeInput({ suggestion: GRAYSCALE })).sections[0].rows[0];
    if (info.kind !== 'info') {
      throw new Error('expected an info row');
    }
    expect(info.label).toBe('suggestion.grayscale.title');
    expect(info.body).toBe('suggestion.grayscale.body');
  });
});
