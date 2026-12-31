import type { ReactNode } from 'react';
import { BottomActionBar } from '../BottomActionBar';
import { usePressGuard } from './use-press-guard';

type PostBarProps = {
  /** The video or the page that this is the button of. */
  page: string;
  /** Another moment of the same page, with another meaning for the same button. */
  step?: string;
  /** Right above the button. */
  note?: ReactNode;
  title: string;
  onPress: () => void;
  isLoading?: boolean;
  isDisabled?: boolean;
  testID: string;
};

/** The one button at the bottom of every page before Post: Next, It's my send and Post itself. */
export function PostBar({ page, ...bar }: PostBarProps) {
  // A button of its own for each page, so a finger that went down on the page before never lifts on this one.
  return <GuardedBar key={page} page={page} {...bar} />;
}

function GuardedBar({ page, step = '', note, title, onPress, isLoading, isDisabled, testID }: PostBarProps) {
  const guard = usePressGuard(`${page}/${step}`);
  return (
    <BottomActionBar
      placement="screen"
      note={note}
      actions={[{ title, onPress: () => guard(onPress), loading: isLoading, disabled: isDisabled, testID }]}
    />
  );
}
