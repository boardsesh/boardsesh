import { createElement, type ReactNode } from 'react';
import type { CardAction } from '../../../CardActionRow';

// Plain elements for the parts of Home's import card. A button carries its variant, for the rule about filled ones.

type Props = { children?: ReactNode; testID?: string; accessibilityLabel?: string };
const box = ({ children, testID, accessibilityLabel }: Props) =>
  createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children);

export const native = (fontScale: () => number) => ({
  Platform: { OS: 'android', select: () => undefined },
  View: box,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: fontScale() }),
});
export const Card = box;
export const Text = ({ children }: Props) => createElement('p', null, children);
export const ProgressTrack = ({ progress, tone }: { progress: number | null; tone: string }) =>
  createElement('progress', { 'data-tone': tone, 'data-fraction': String(progress) });
export const PressableSurface = ({ children, testID, accessibilityLabel, onPress }: Props & { onPress: () => void }) =>
  createElement('button', { 'data-testid': testID, 'aria-label': accessibilityLabel, onClick: onPress }, children);

const button = ({ title, onPress, variant = 'filled', testID }: CardAction) =>
  createElement('button', { key: testID, 'data-testid': testID, 'data-variant': variant, onClick: onPress }, title);
export const CardActionRow = (props: { primary: CardAction; secondary?: CardAction; leading?: ReactNode }) =>
  createElement('div', null, props.leading, button(props.primary), props.secondary && button(props.secondary));
