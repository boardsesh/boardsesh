// Shared props for the platform-split RadioGroup: RadioGroup.ios.tsx draws rows with
// a checkmark, RadioGroup.android.tsx a native @expo/ui Jetpack Compose RadioButton
// group. The split keeps the Compose tree, which resolves native views at module
// load, off the iOS bundle.

export type RadioOption<T extends string> = {
  value: T;
  label: string;
  /** What a screen reader says for the label, where that is no words, as "12×14". */
  spokenLabel?: string;
  /** A second line under the label. */
  description?: string;
  spokenDescription?: string;
  /** Dims the row and stops it taking taps. */
  disabled?: boolean;
};

export type RadioGroupProps<T extends string> = {
  options: ReadonlyArray<RadioOption<T>>;
  /** The selected option, or `null` when the climber hasn't picked one yet (no row checked). */
  value: T | null;
  onChange: (value: T) => void;
};
