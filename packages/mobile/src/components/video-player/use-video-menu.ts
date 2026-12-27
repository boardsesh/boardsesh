import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { iconMap } from '../icon-map';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { LinkElsewhere } from './use-links-elsewhere';

type VideoActions = {
  isMine: boolean;
  climberName: string;
  /** Each is null where it can't be done. */
  shareToInstagram: (() => void) | null;
  save: (() => void) | null;
  shareLink: (() => void) | null;
  /** The same send on Instagram or TikTok, which has no card of its own next to this video. */
  linksElsewhere?: readonly LinkElsewhere[];
  changeLog: (() => void) | null;
  changeBoard: (() => void) | null;
  openProfile: (() => void) | null;
  report: (() => void) | null;
  reportClimber: { label: string; run: () => void } | null;
  block: { label: string; run: () => void } | null;
  /** For the owner of the Spraywall it is on. */
  takeOffWall: (() => void) | null;
  remove: { label: string; run: () => void };
  /** Your videos, for a log with an attempt that is on no page here. */
  seeAttempts?: (() => void) | null;
};

const NO_LINKS: readonly LinkElsewhere[] = [];

/** The ⋯ on a video, the one place for everything that can be done with it. */
export function useVideoMenu({
  isMine,
  climberName,
  shareToInstagram,
  save,
  shareLink,
  linksElsewhere = NO_LINKS,
  changeLog,
  changeBoard,
  openProfile,
  report,
  reportClimber,
  block,
  takeOffWall,
  remove: { label: removeLabel, run: remove },
  seeAttempts = null,
}: VideoActions): CompareMenuAction[] {
  const { t } = useTranslation('video');
  const blockLabel = block?.label;
  const runBlock = block?.run;
  const reportClimberLabel = reportClimber?.label;
  const runReportClimber = reportClimber?.run;
  return useMemo(() => {
    const row = (label: string, systemIcon: string, onSelect: (() => void) | null): CompareMenuAction[] =>
      onSelect ? [{ label, systemIcon, onSelect }] : [];
    const elsewhere = linksElsewhere.flatMap(({ site, open, report: reportLink }) => [
      ...row(t('player.openOn', { site }), iconMap['open.external'].ios, open),
      ...row(t('player.reportLink', { site }), 'flag', reportLink),
    ]);
    if (isMine) {
      return [
        // What they can still change about it is on top.
        ...row(t('log.change'), 'text.book.closed', changeLog),
        ...row(t('place.change'), 'building.2', changeBoard),
        ...row(t('yours.shareInstagram'), 'camera', shareToInstagram),
        ...row(t('player.save'), 'square.and.arrow.down', save),
        ...row(t('player.shareLink'), 'link', shareLink),
        ...elsewhere,
        ...row(t('attemptPage.all'), iconMap.frames.ios, seeAttempts),
        { label: removeLabel, systemIcon: 'trash', destructive: true, dividerBefore: true, onSelect: remove },
      ];
    }
    const against = [
      ...row(t('report.title'), 'flag', report),
      ...row(reportClimberLabel ?? '', 'flag', runReportClimber ?? null),
      ...row(blockLabel ?? '', 'nosign', runBlock ?? null).map((block) => ({ ...block, destructive: true })),
      ...row(t('wall.takeOff'), 'rectangle.badge.minus', takeOffWall).map((off) => ({ ...off, destructive: true })),
    ];
    return [
      ...row(t('player.profile', { name: climberName }), 'person.crop.circle', openProfile),
      ...row(t('player.shareLink'), 'link', shareLink),
      ...elsewhere,
      ...against.map((action, index) => ({ ...action, dividerBefore: index === 0 })),
    ];
  }, [
    t,
    isMine,
    climberName,
    shareToInstagram,
    save,
    shareLink,
    linksElsewhere,
    changeLog,
    changeBoard,
    openProfile,
    report,
    reportClimberLabel,
    runReportClimber,
    blockLabel,
    runBlock,
    takeOffWall,
    removeLabel,
    remove,
    seeAttempts,
  ]);
}
