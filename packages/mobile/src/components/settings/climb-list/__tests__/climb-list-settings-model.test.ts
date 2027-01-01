import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIMB_ROW_DISPLAY, CLIMB_ROW_FIELD_IDS, matchClimbRowPreset } from '../../../../lib/climb-row-display';
import { buildClimbListSettingsModel, climbRowPresetLabel } from '../climb-list-settings-model';
const translate = (key: string) => key;
const PLACE_ROW = { enabled: true, onChange: () => {} };

describe('Climb list settings model', () => {
  it('exposes every switch once, with preview before the controls', () => {
    const model = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: 'example',
      previewHeight: 177,
      layout: null,
      tabBarSearch: null,
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    expect(model.sections.map((section) => section.key)).toEqual([
      'preview',
      'picture',
      'underName',
      'yourClimbing',
      'actions',
      'placeRow',
    ]);
    expect(model.sections[0].rows[0]).toMatchObject({ kind: 'custom', height: 177, content: 'example' });
    const fields = model.sections.flatMap((section) => section.rows).filter((row) => row.kind === 'toggle');
    expect(fields.map((row) => row.key).sort()).toEqual([...CLIMB_ROW_FIELD_IDS, 'climbsPlaceRow'].sort());
  });
  it('reflects and writes a handmade mix without touching grade preferences', () => {
    const setField = vi.fn();
    const display = { ...DEFAULT_CLIMB_ROW_DISPLAY, setter: false, quickActions: false };
    const model = buildClimbListSettingsModel({
      display,
      t: translate,
      setField,
      preview: null,
      previewHeight: 177,
      layout: null,
      tabBarSearch: null,
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    const setter = model.sections.flatMap((section) => section.rows).find((row) => row.key === 'setter');
    expect(setter?.kind).toBe('toggle');
    if (setter?.kind !== 'toggle') {
      throw new Error('Missing setter switch');
    }
    expect(setter.value).toBe(false);
    setter.onValueChange(true);
    expect(setField).toHaveBeenCalledWith('setter', true);
    expect(climbRowPresetLabel(matchClimbRowPreset(display), translate)).toBe(
      'mobile.settings.climbList.presets.custom',
    );
    expect(model.sections.find((section) => section.key === 'underName')?.footer).toBe(
      'mobile.settings.climbList.gradeFooter',
    );
  });
  it('offers One column / Two columns right after the preview where two columns are possible', () => {
    const onChange = vi.fn();
    const model = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: null,
      previewHeight: 177,
      layout: { value: 'two', onChange },
      tabBarSearch: null,
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    expect(model.sections.map((section) => section.key).slice(0, 2)).toEqual(['preview', 'layout']);
    const layoutSection = model.sections.find((section) => section.key === 'layout');
    expect(layoutSection?.title).toBe('mobile.settings.climbList.layout.title');
    expect(layoutSection?.footer).toBe('mobile.settings.climbList.layout.footer');
    const row = layoutSection?.rows[0];
    if (row?.kind !== 'segmented') {
      throw new Error('Missing layout control');
    }
    expect(row.options.map((option) => option.key)).toEqual(['one', 'two']);
    expect(row.selectedKey).toBe('two');
    row.onSelect('one');
    expect(onChange).toHaveBeenCalledWith('one');
  });

  it('leaves the layout section out where two columns can never fit', () => {
    const model = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: null,
      previewHeight: 177,
      layout: null,
      tabBarSearch: null,
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    expect(model.sections.some((section) => section.key === 'layout')).toBe(false);
  });

  it('leaves the tab bar section out where the bar has no search tab', () => {
    const model = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: null,
      previewHeight: 177,
      layout: null,
      tabBarSearch: null,
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    expect(model.sections.map((section) => section.key)).not.toContain('tabBar');
  });
  it('ends with the tab bar switch, which restores the old bar when turned off', () => {
    const onChange = vi.fn();
    const model = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: null,
      previewHeight: 177,
      layout: null,
      tabBarSearch: { enabled: true, onChange },
      placeRow: PLACE_ROW,
      climbLaterShelf: null,
    });
    const section = model.sections.at(-1);
    expect(section).toMatchObject({
      key: 'tabBar',
      title: 'mobile.settings.tabBarSearch.sectionTitle',
      footer: 'mobile.settings.tabBarSearch.footer',
    });
    const row = section?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('Missing tab bar switch');
    }
    expect(row).toMatchObject({ key: 'climbsTabBarSearch', label: 'mobile.settings.tabBarSearch.title', value: true });
    row.onValueChange(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('has the way back for a hidden Climb later shelf after the place row, and not signed out', () => {
    const onChange = vi.fn();
    const build = (climbLaterShelf: Parameters<typeof buildClimbListSettingsModel>[0]['climbLaterShelf']) =>
      buildClimbListSettingsModel({
        display: DEFAULT_CLIMB_ROW_DISPLAY,
        t: translate,
        setField: vi.fn(),
        preview: null,
        previewHeight: 177,
        layout: null,
        tabBarSearch: null,
        placeRow: PLACE_ROW,
        climbLaterShelf,
      });
    expect(build(null).sections.map((section) => section.key)).not.toContain('climbLater');
    const { sections } = build({ enabled: false, onChange });
    expect(sections.map((section) => section.key).slice(-2)).toEqual(['placeRow', 'climbLater']);
    const row = sections.at(-1)?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('Missing Climb later switch');
    }
    expect(row).toMatchObject({
      label: 'climbLater.shelf.show',
      subtitle: 'climbLater.shelf.showDescription',
      value: false,
    });
    row.onValueChange(true);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('shows and hides the board and gym line above the list', () => {
    const onChange = vi.fn();
    const { sections } = buildClimbListSettingsModel({
      display: DEFAULT_CLIMB_ROW_DISPLAY,
      t: translate,
      setField: vi.fn(),
      preview: null,
      previewHeight: 177,
      layout: null,
      tabBarSearch: null,
      placeRow: { enabled: true, onChange },
      climbLaterShelf: null,
    });
    const row = sections.find((section) => section.key === 'placeRow')?.rows[0];
    if (row?.kind !== 'toggle') {
      throw new Error('Missing place row switch');
    }
    expect(row).toMatchObject({ label: 'mobile.settings.climbList.placeRow.title', value: true });
    row.onValueChange(false);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
