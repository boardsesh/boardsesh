import { describe, it, expect } from 'vitest';
import { openingTags, readMobileSources, stripComments } from './source-scan';

// The app supports two places for an action, and only two. See
// docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
//
// 1. The top bar, the default for every sheet, modal route and flow step:
//    SheetTopBar through a sheet's `header`, useHeaderActions on a screen. A top
//    bar never moves with the keyboard, the bottom inset or error text.
// 2. A bottom action bar, BottomActionBar: large buttons pinned in thumb reach,
//    for a decision screen (equal answers, nothing to edit) or a quick repeated
//    commit (logging an ascent). Every file that uses it is listed below.
//
// This is a source scan, not a render test: it fails when a file passes
// `footer=` to ModalSheet / Sheet, imports useSheetColumnStyle (the hook a
// hand-rolled sheet needs to pin its own footer) or imports BottomActionBar,
// unless the file is on the list below.
// sheet-actions-in-top-bar.test.ts catches the other way round: a Done or
// Cancel button left in a sheet's body.
//
// Known gaps, accepted for a cheap scan: a footer passed through a spread
// (`<ModalSheet {...props}>`) is invisible to it, and see stripComments.

/** The two footers the rule keeps for good. */
const PERMANENT_FOOTERS = [
  // Attempt / Save stay in thumb reach while logging an ascent.
  'src/components/LogAscentSheetView.tsx',
  // A composer: the input and Send sit at the bottom, Messages-style.
  'src/components/you/CommentSheetView.tsx',
];

/**
 * The bottom action bar's users. Each new one is a reviewed choice: a decision
 * screen or a quick repeated commit, never a form or a flow step.
 */
const BOTTOM_ACTION_BAR_ALLOWLIST = new Set([
  // Analytics consent: Allow and No thanks are equal answers with nothing to
  // edit, so both sit at the bottom with equal weight (owner decision, #8681).
  'src/components/privacy/PrivacyConsentView.tsx',
  // Logging an ascent: Attempt / Save stay in thumb reach, Save emphasised.
  'src/components/LogAscentSheetView.tsx',
  // "Bring your logbook", the once-only offer: one question, two answers (bring
  // it, not now) and nothing to edit, so both sit at the bottom (owner decision,
  // the E1 entry page).
  'src/components/logbook-import/LogbookOfferPage.tsx',
  // The same offer before the first board pick, "Which app did you log on?":
  // the brand rows are the answers and Not now sits at the bottom (owner
  // decision, logbook before the pick).
  'src/components/logbook-import/LogbookPickPage.tsx',
  // "Which board do you climb on?", the onboarding decision screen: the owner
  // asked for Find my board (and the offline skip, when there is nothing to
  // pick) as large buttons at the bottom instead of the top bar.
  'src/components/onboarding/OnboardingBoardStepView.tsx',
  // The comp judge pad (#8916): a judge taps Fell or Sent for every go while
  // watching the wall, dozens of times a category, so both stay under the
  // thumb. Close and Next climb stay in the top bar.
  'src/components/comp-console/JudgePadView.tsx',
  // Checking imported videos (#9565): "Did you send it?" is Attempt or Send and
  // "Split it?" is two answers, video after video, so they stay under the thumb
  // (owner decision). Close and Skip are in the top bar.
  'src/components/import-wizard/CheckView.tsx',
  // The end of an import: Post is the one next step, under the thumb while they
  // look through the grid (owner decision). Done is in the top bar.
  'src/components/import-wizard/DoneView.tsx',
  // Checking a video before it is posted: one look and one button, video after
  // video, so it stays under the thumb like in Reels (owner decision, the
  // "barest" layout). Close stays in the top bar.
  'src/components/video-post/PostSendView.tsx',
  // The page after it, about all of them: Post is where the button of each look
  // was. Back stays in the top bar (same owner decision).
  'src/components/video-post/SendDetails.tsx',
  // Lining up two videos: a climber lines up one move after the other with a
  // thumb on the filmstrips right above, so the button stays there too. Close
  // and Done stay in the top bar (owner-approved redesign).
  'src/components/video-compare/LineUpActions.tsx',
]);

/** Where BottomActionBar is defined: not a use of it. */
const BOTTOM_ACTION_BAR_HOME = new Set(['src/components/BottomActionBar.tsx']);

/** Footers still to move to the top bar. Each later PR deletes its lines. */
const PENDING_FOOTERS: string[] = [];

const FOOTER_ALLOWLIST = new Set([...PERMANENT_FOOTERS, ...PENDING_FOOTERS]);

/** Hand-rolled sheets that bound their own column. Shrink-only. */
const SHEET_COLUMN_STYLE_ALLOWLIST = new Set([
  'src/components/Sheet.tsx',
  'src/components/ModalSheet.tsx',
  // No footer any more, but still a raw native sheet with a scroll body, which
  // needs the iOS column bound to scroll at all (#3330). It can't move onto
  // ModalSheet: Apply commits from the native close and the sub-picker round
  // trip restores the scroll offset through its own scroll ref.
  'src/components/ClimbFilterSheet.tsx',
  // The same shape as ClimbFilterSheet: it pushes the setter picker route and
  // restores its scroll offset through useSheetSubRoute when it re-presents.
  'src/components/you/LogbookFilterSheet.tsx',
  // The permanent LogAscentSheet composer measures both snap points so its
  // pinned Attempt / Save row stays visible while logging (#6507).
  'src/components/use-create-tick-snap-points.ts',
]);

/** Where useSheetColumnStyle is defined. */
const SHEET_COLUMN_STYLE_HOME = new Set(['src/components/use-sheet-column-style.ts']);

function sheetOpeningTags(source: string): string[] {
  return openingTags(source, ['ModalSheet', 'Sheet']);
}

function passesSheetFooter(source: string): boolean {
  return sheetOpeningTags(stripComments(source)).some((tag) => /\sfooter\s*=/.test(tag));
}

function importsSheetColumnStyle(source: string): boolean {
  return /import\s[^;]*\buseSheetColumnStyle\b[^;]*\sfrom\s/.test(stripComments(source));
}

function importsBottomActionBar(source: string): boolean {
  const code = stripComments(source);
  return /import\s[^;]*\bBottomActionBar\b[^;]*\sfrom\s/.test(code) || /<BottomActionBar\b/.test(code);
}

const SOURCES = readMobileSources();

describe('no pinned bottom footers on sheets', () => {
  it('scans a real source tree', () => {
    expect(SOURCES.size).toBeGreaterThan(200);
    expect(SOURCES.has('src/components/ModalSheet.tsx')).toBe(true);
  });

  it('no file outside the allowlist passes footer= to ModalSheet or Sheet', () => {
    const offenders = [...SOURCES]
      .filter(([path, source]) => !FOOTER_ALLOWLIST.has(path) && passesSheetFooter(source))
      .map(([path]) => path);
    // Put the actions in a SheetTopBar through the sheet's `header` instead.
    expect(offenders).toEqual([]);
  });

  it('no file outside the allowlist imports useSheetColumnStyle', () => {
    const offenders = [...SOURCES]
      .filter(
        ([path, source]) =>
          !SHEET_COLUMN_STYLE_ALLOWLIST.has(path) &&
          !SHEET_COLUMN_STYLE_HOME.has(path) &&
          importsSheetColumnStyle(source),
      )
      .map(([path]) => path);
    // Use ModalSheet / Sheet with a SheetTopBar header instead of a hand-rolled sheet.
    expect(offenders).toEqual([]);
  });

  it('no file outside the allowlist uses BottomActionBar', () => {
    const offenders = [...SOURCES]
      .filter(
        ([path, source]) =>
          !BOTTOM_ACTION_BAR_ALLOWLIST.has(path) && !BOTTOM_ACTION_BAR_HOME.has(path) && importsBottomActionBar(source),
      )
      .map(([path]) => path);
    // Put the actions in the top bar. A new decision screen joins the list in review.
    expect(offenders).toEqual([]);
  });

  it.each([...BOTTOM_ACTION_BAR_ALLOWLIST])(
    '%s still uses BottomActionBar (delete it from the list if not)',
    (path) => {
      const source = SOURCES.get(path);
      expect(source, `${path} no longer exists`).toBeDefined();
      expect(importsBottomActionBar(source ?? '')).toBe(true);
    },
  );

  it.each([...SHEET_COLUMN_STYLE_ALLOWLIST])(
    '%s still imports useSheetColumnStyle (delete it from the list if not)',
    (path) => {
      const source = SOURCES.get(path);
      expect(source, `${path} no longer exists`).toBeDefined();
      expect(importsSheetColumnStyle(source ?? '')).toBe(true);
    },
  );

  // A file that has moved its actions to the top bar must leave the list, so
  // the list only ever shrinks and never hides a new footer.
  it.each([...FOOTER_ALLOWLIST])('%s still passes a sheet footer (delete it from the list if not)', (path) => {
    const source = SOURCES.get(path);
    expect(source, `${path} no longer exists`).toBeDefined();
    expect(passesSheetFooter(source ?? '')).toBe(true);
  });
});

describe('the footer scanner', () => {
  it('finds a footer prop after an arrow-function prop', () => {
    const source = `<ModalSheet visible onClose={() => a > b} footer={<Button title="Save" />}>body</ModalSheet>`;
    expect(passesSheetFooter(source)).toBe(true);
  });

  it('finds a footer on Sheet', () => {
    expect(passesSheetFooter(`<Sheet\n  sheetRef={ref}\n  footer={bar}\n>`)).toBe(true);
  });

  it('ignores a footer on a different component and in comments', () => {
    expect(passesSheetFooter(`<Section footer={<Text>x</Text>} />`)).toBe(false);
    expect(passesSheetFooter(`// <ModalSheet footer={x}>\n<ModalSheet header={bar}>`)).toBe(false);
  });

  it('ignores a footer inside the body, past the opening tag', () => {
    expect(passesSheetFooter(`<ModalSheet visible>\n<Section footer={x} />\n</ModalSheet>`)).toBe(false);
  });

  it('finds a BottomActionBar import, but not a mention in a comment', () => {
    expect(importsBottomActionBar(`import { BottomActionBar } from '../BottomActionBar';`)).toBe(true);
    expect(importsBottomActionBar(`// Unlike BottomActionBar, this sits in the top bar.`)).toBe(false);
  });
});
