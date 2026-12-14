// The "Bring your logbook" route (`/import-logbook`) as data: which rows the
// list shows and in what order, what each row's status pill says, where a tap
// goes, and the stack of steps the one screen walks through. Pure, so every
// branch is tested; the views only render what this decides.
import type { LogbookImportState } from '@boardsesh/shared-schema/generated';
import type { LogbookImportRow } from '@boardsesh/graphql/operations/logbook-import-status';

/** Every board brand Boardsesh can bring a logbook over from. */
export const LOGBOOK_IMPORT_BRANDS = [
  'kilter',
  'tension',
  'decoy',
  'touchstone',
  'grasshopper',
  'soill',
  'moonboard',
] as const;
export type LogbookImportBrand = (typeof LOGBOOK_IMPORT_BRANDS)[number];
/** The brands that sign in to an Aurora-built app (and so can also bring a file). */
export type AuroraImportBrand = Exclude<LogbookImportBrand, 'moonboard'>;

/** The four smaller Aurora brands, behind one "Other Aurora boards" row. */
export const OTHER_AURORA_BRANDS = ['decoy', 'touchstone', 'grasshopper', 'soill'] as const;
type OtherAuroraBrand = (typeof OTHER_AURORA_BRANDS)[number];

/** One row of the list. */
export type ListRowKey = 'kilter' | 'moonboard' | 'tension' | 'other';
const DEFAULT_ROW_ORDER: readonly ListRowKey[] = ['kilter', 'moonboard', 'tension', 'other'];

export function isLogbookImportBrand(value: unknown): value is LogbookImportBrand {
  return typeof value === 'string' && (LOGBOOK_IMPORT_BRANDS as readonly string[]).includes(value);
}

function isOtherAuroraBrand(brand: LogbookImportBrand): brand is OtherAuroraBrand {
  return (OTHER_AURORA_BRANDS as readonly string[]).includes(brand);
}

export function isAuroraImportBrand(brand: LogbookImportBrand): brand is AuroraImportBrand {
  return brand !== 'moonboard';
}

export function rowKeyForBrand(brand: LogbookImportBrand): ListRowKey {
  return isOtherAuroraBrand(brand) ? 'other' : brand;
}

export function brandsForRow(row: ListRowKey): readonly LogbookImportBrand[] {
  return row === 'other' ? OTHER_AURORA_BRANDS : [row];
}

/** The rows in display order: the climber's main board first, the rest as they are. */
export function orderListRows(mainBoard: string | null | undefined): ListRowKey[] {
  if (!isLogbookImportBrand(mainBoard)) {
    return [...DEFAULT_ROW_ORDER];
  }
  const main = rowKeyForBrand(mainBoard);
  return [main, ...DEFAULT_ROW_ORDER.filter((row) => row !== main)];
}

/** What a row's status pill says. */
export type ImportPill =
  | { kind: 'queued' }
  | { kind: 'copying' }
  | { kind: 'done'; ticksAdded: number }
  | { kind: 'sign-in-again' };

export function pillForState(state: LogbookImportState, ticksAdded: number): ImportPill | null {
  switch (state) {
    case 'QUEUED':
      return { kind: 'queued' };
    case 'COPYING':
      return { kind: 'copying' };
    case 'DONE':
      return { kind: 'done', ticksAdded };
    case 'FAILED':
    case 'NEEDS_RELINK':
      return { kind: 'sign-in-again' };
    case 'NOT_LINKED':
      return null;
  }
}

// Lower is shown first when a row covers several brands.
const PILL_PRIORITY: Record<ImportPill['kind'], number> = {
  copying: 0,
  queued: 1,
  'sign-in-again': 2,
  done: 3,
};

export type BrandStatus = { brand: LogbookImportBrand; pill: ImportPill };

/** One brand's status, or null when it was never started. */
export function statusForBrand(
  brand: LogbookImportBrand,
  imports: readonly LogbookImportRow[] | undefined,
): BrandStatus | null {
  const row = imports?.find((entry) => entry.boardType === brand);
  const pill = row ? pillForState(row.state, row.ticksAdded) : null;
  return pill ? { brand, pill } : null;
}

/** A row's status: for "Other Aurora boards" the most pressing of its brands. */
export function statusForRow(row: ListRowKey, imports: readonly LogbookImportRow[] | undefined): BrandStatus | null {
  let best: BrandStatus | null = null;
  for (const brand of brandsForRow(row)) {
    const status = statusForBrand(brand, imports);
    if (status && (best === null || PILL_PRIORITY[status.pill.kind] < PILL_PRIORITY[best.pill.kind])) {
      best = status;
    }
  }
  return best;
}

export function isImportUnderWay(imports: readonly LogbookImportRow[] | undefined): boolean {
  return imports?.some((row) => row.state === 'QUEUED' || row.state === 'COPYING') ?? false;
}

/** Which line sits above the list. */
export type ListIntro = 'fresh' | 'under-way' | 'done';

export function listIntroFor(imports: readonly LogbookImportRow[] | undefined): ListIntro {
  if (isImportUnderWay(imports)) {
    return 'under-way';
  }
  return imports?.some((row) => row.state === 'DONE') ? 'done' : 'fresh';
}

/** One step of the route. The screen shows the last one in the stack. */
export type LogbookImportStep =
  | { kind: 'list' }
  | { kind: 'other-boards' }
  | { kind: 'kilter-fork' }
  | { kind: 'sign-in'; brand: LogbookImportBrand }
  | { kind: 'file'; brand: AuroraImportBrand }
  | { kind: 'on-their-way'; brand: LogbookImportBrand };

/** Where a tap goes: a step in this screen, or the arrival replay for a brand that is in. */
export type ImportTap = { kind: 'step'; step: LogbookImportStep } | { kind: 'arrival'; brand: LogbookImportBrand };

/** The first step for a brand nobody has started: Kilter asks which app first. */
function firstStepForBrand(brand: LogbookImportBrand): LogbookImportStep {
  return brand === 'kilter' ? { kind: 'kilter-fork' } : { kind: 'sign-in', brand };
}

export function tapForBrand(brand: LogbookImportBrand, status: BrandStatus | null): ImportTap {
  if (status?.pill.kind === 'done') {
    return { kind: 'arrival', brand };
  }
  // A saved login that stopped working is fixed by signing in again. Kilter's
  // only saved login is the new app's, so it skips the fork.
  if (status?.pill.kind === 'sign-in-again') {
    return { kind: 'step', step: { kind: 'sign-in', brand } };
  }
  return { kind: 'step', step: firstStepForBrand(brand) };
}

export function tapForRow(row: ListRowKey, imports: readonly LogbookImportRow[] | undefined): ImportTap {
  if (row === 'other') {
    return { kind: 'step', step: { kind: 'other-boards' } };
  }
  return tapForBrand(row, statusForBrand(row, imports));
}

export type LogbookImportFlow = { steps: readonly LogbookImportStep[] };

export type LogbookImportFlowAction =
  | { type: 'open'; step: LogbookImportStep }
  | { type: 'back' }
  /** The sign-in or the request went through: the stack becomes the list and the "on their way" page. */
  | { type: 'started'; brand: LogbookImportBrand }
  /** "Add another board": back to the list, nothing else in the stack. */
  | { type: 'add-another' };

const LIST_STEP: LogbookImportStep = { kind: 'list' };

/**
 * The stack for a `?board=` deep link: straight to that brand's first step,
 * with the list (and for a smaller Aurora brand its sub-list) under it so Back
 * lands somewhere sensible. Anything else opens the list.
 */
export function initialFlow(boardParam: unknown): LogbookImportFlow {
  if (!isLogbookImportBrand(boardParam)) {
    return { steps: [LIST_STEP] };
  }
  const under: LogbookImportStep[] = isOtherAuroraBrand(boardParam)
    ? [LIST_STEP, { kind: 'other-boards' }]
    : [LIST_STEP];
  return { steps: [...under, firstStepForBrand(boardParam)] };
}

export function logbookImportFlowReducer(flow: LogbookImportFlow, action: LogbookImportFlowAction): LogbookImportFlow {
  switch (action.type) {
    case 'open':
      return { steps: [...flow.steps, action.step] };
    case 'back':
      return flow.steps.length > 1 ? { steps: flow.steps.slice(0, -1) } : flow;
    case 'started':
      return { steps: [LIST_STEP, { kind: 'on-their-way', brand: action.brand }] };
    case 'add-another':
      return { steps: [LIST_STEP] };
  }
}

export function currentStep(flow: LogbookImportFlow): LogbookImportStep {
  return flow.steps[flow.steps.length - 1] ?? LIST_STEP;
}

/** The pill an "on their way" page shows before the server has a row: MoonBoard copies wait in line. */
export function startedPillFor(
  brand: LogbookImportBrand,
  imports: readonly LogbookImportRow[] | undefined,
): ImportPill {
  return statusForBrand(brand, imports)?.pill ?? (brand === 'moonboard' ? { kind: 'queued' } : { kind: 'copying' });
}
