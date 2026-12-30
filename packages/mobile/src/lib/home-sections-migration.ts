// Home v3 (#9611) gave Home a new order and new sections under a new key,
// `homeSectionsV2`. This carries a climber's `homeSectionsV1` over, once: the new
// order for everyone, and what they had switched off stays off. V1 itself is
// never written again.
import {
  sanitiseSectionLayout,
  isSameSectionLayout,
  type SectionLayoutRecord,
  type SectionLayoutSpec,
} from './section-layout';

/** The V1 sections that became another one. V1's `board` became the board card in Jump back in, which always shows. */
const RENAMED: Readonly<Record<string, string>> = { climbingNow: 'rings' };

/**
 * The V2 record for a stored V1 one, or `null` for the defaults.
 *
 * Only hides carry over: V1 wrote a switch for every section, so one that is on
 * doesn't say the climber chose it. Fresh beta is the exception, as V1 only
 * wrote its switch once they used it. A section V1 never had gets no switch
 * here, so `sanitiseSectionLayout` starts it on its default, or off for a
 * climber who had switched everything off.
 *
 * V1's own switches say who that is. Session goes off by default and Your board
 * is gone, so a climber who only kept those has every V2 switch off without
 * having emptied anything: `emptied: false` says so, here and at later launches.
 */
export function migrateHomeSectionsV1<Id extends string>(
  spec: SectionLayoutSpec<Id>,
  stored: unknown,
): SectionLayoutRecord | null {
  if (typeof stored !== 'object' || stored === null || !('version' in stored) || stored.version !== 1) {
    return null;
  }
  const storedVisible = 'visible' in stored ? stored.visible : null;
  if (typeof storedVisible !== 'object' || storedVisible === null) {
    return null;
  }
  const visible: Record<string, boolean> = {};
  for (const [storedId, isOn] of Object.entries(storedVisible)) {
    const sectionId = spec.ids.find((candidate) => candidate === (RENAMED[storedId] ?? storedId));
    if (sectionId === undefined || typeof isOn !== 'boolean') {
      continue;
    }
    visible[sectionId] = isOn && (sectionId === 'beta' || spec.defaults.visible[sectionId]);
  }
  const keptOnlyWhatChanged = Object.values(storedVisible).includes(true) && !Object.values(visible).includes(true);
  const choices = { visible, ...(keptOnlyWhatChanged ? { emptied: false as const } : null) };
  const layout = sanitiseSectionLayout(spec, choices);
  return 'beta' in visible || !isSameSectionLayout(layout, spec.defaults)
    ? { version: 1, order: layout.order, ...choices }
    : null;
}
