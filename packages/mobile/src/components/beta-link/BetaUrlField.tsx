import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { textStyles } from '../../theme/typography';
import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { useSheetScrollIntoView } from '../sheet-scroll-into-view';
import { Text } from '../Text';

type BetaUrlFieldProps = {
  value: string;
  /** Shows the invalid-URL message under the input. */
  invalid: boolean;
  /** What to paste, in the words of the sheet it is on. Also its spoken name. */
  placeholder: string;
  onChangeText: (next: string) => void;
  onSubmit: () => void;
};

/** The paste field and its error. The wrapper scrolls above the keyboard, so
 *  the error clears it too. */
export function BetaUrlField({ value, invalid, placeholder, onChangeText, onSubmit }: BetaUrlFieldProps) {
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const fieldRef = useRef<ViewInstance>(null);
  const scrollIntoView = useSheetScrollIntoView();
  const [focused, setFocused] = useState(false);
  const handleFocus = useCallback(() => {
    setFocused(true);
  }, []);
  const handleBlur = useCallback(() => {
    setFocused(false);
  }, []);
  // The error line grows the wrapper after the focus reveal measured it, so
  // scroll again to keep the error above the keyboard. `follow`, not `reveal`:
  // it never moves the sheet's detent.
  const handleLayout = useCallback(() => {
    if (focused && fieldRef.current) {
      scrollIntoView?.follow(fieldRef.current);
    }
  }, [focused, scrollIntoView]);
  return (
    <View ref={fieldRef} style={styles.field} onLayout={handleLayout}>
      <BottomSheetTextInput
        value={value}
        onChangeText={onChangeText}
        sheetRevealTargetRef={fieldRef}
        onFocus={handleFocus}
        onBlur={handleBlur}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={systemColors.secondaryLabel}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="send"
        onSubmitEditing={onSubmit}
        style={[
          styles.input,
          {
            color: systemColors.label,
            backgroundColor: systemColors.secondaryGroupedBackground,
            borderColor: focused ? brandColors.primary : systemColors.separator,
          },
        ]}
      />
      {invalid && (
        <Text variant="footnote" color={brandColors.error}>
          {t('mobile.betaVideos.urlInvalid')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: spacing[1],
  },
  input: {
    borderWidth: 2,
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    fontSize: textStyles.callout.fontSize,
  },
});
