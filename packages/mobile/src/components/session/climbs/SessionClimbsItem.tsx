import type { ComponentProps } from 'react';
import { ClimbsHeading } from './ClimbsHeading';
import { PlannedClimbRow } from './PlannedClimbRow';
import type { SessionClimbsRow } from './session-climb-rows';
import { SessionClimbRow } from './SessionClimbRow';

type SessionClimbsItemProps = Omit<ComponentProps<typeof SessionClimbRow>, 'entry' | 'set' | 'isVariant'> & {
  row: SessionClimbsRow;
};

/** One item of the page's list. */
export function SessionClimbsItem({ row, ...climb }: SessionClimbsItemProps) {
  switch (row.type) {
    case 'heading':
      return <ClimbsHeading heading={row.heading} isFirst={row.isFirst} />;
    case 'climb':
      return <SessionClimbRow entry={row.entry} set={row.set} isVariant={row.isVariant} {...climb} />;
    case 'planned':
      return <PlannedClimbRow climb={row.climb} set={row.set} />;
  }
}
