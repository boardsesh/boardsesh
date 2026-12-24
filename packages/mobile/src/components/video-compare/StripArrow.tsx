import { HoldButton } from './HoldButton';
import { STRIP_HEIGHT } from './StripStills';

type StripArrowProps = {
  icon: 'chevron.left' | 'chevron.right';
  label: string;
  /** In whatever the strip counts in. */
  by: number;
  onNudge: (by: number) => void;
};

/** One small step along a strip of stills. Holding it runs on. */
export function StripArrow({ icon, label, by, onNudge }: StripArrowProps) {
  return <HoldButton icon={icon} label={label} onStep={() => onNudge(by)} height={STRIP_HEIGHT} />;
}
