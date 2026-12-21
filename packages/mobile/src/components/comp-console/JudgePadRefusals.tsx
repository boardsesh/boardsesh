import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { PadRefusal } from '../../lib/comps/comp-pad-refusals';
import { CompNotices } from './CompNotices';
import { refusalLine } from './judge-pad-copy';

type RefusalNoticesProps = {
  refusals: readonly PadRefusal[];
  onDismiss: (tapId: string) => void;
};

/**
 * One line per tap the server turned down, at the top of the pad, until the
 * judge dismisses it or a later tap for that climber counts.
 */
export const RefusalNotices = memo(function RefusalNotices({ refusals, onDismiss }: RefusalNoticesProps) {
  const { t } = useTranslation('comps');
  const notices = useMemo(
    () => refusals.map((refusal) => ({ id: refusal.id, line: refusalLine(t, refusal) })),
    [refusals, t],
  );
  return <CompNotices notices={notices} onDismiss={onDismiss} testID="judge-pad-refusals" />;
});
