import type { ReactElement } from 'react';
import { useMirrorBadgeStatus, type MirrorBadgeTarget } from '../hooks/use-mirror-badge-status';
import type { AscentStatusValue } from '../lib/ascent-status-utils';

type MirrorBadgeStatusProps = {
  target: MirrorBadgeTarget | null;
  children: (mirrorStatus: AscentStatusValue | null) => ReactElement;
};

/**
 * Hands a Mirror button the mirror's result, subscribing to the logbook only
 * while a badge can show. With no target (the switch is off, the board cannot
 * mirror, the iPhone bar) nothing subscribes, so a logbook merge while a list
 * scrolls does not re-render the button.
 */
export function MirrorBadgeStatus({ target, children }: MirrorBadgeStatusProps): ReactElement {
  return target ? (
    <SubscribedMirrorBadgeStatus target={target}>{children}</SubscribedMirrorBadgeStatus>
  ) : (
    children(null)
  );
}

function SubscribedMirrorBadgeStatus({
  target,
  children,
}: {
  target: MirrorBadgeTarget;
  children: MirrorBadgeStatusProps['children'];
}): ReactElement {
  return children(useMirrorBadgeStatus(target));
}
