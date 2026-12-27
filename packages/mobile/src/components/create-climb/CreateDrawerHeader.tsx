import { memo, useCallback, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import { AppMenu } from '../AppMenu';
import { LargeContentViewer } from '../LargeContentViewer';
import { SheetTopBarLayout, SheetTopBarLeadingButton, SheetTopBarTrailingButton } from '../SheetTopBar';
import { GlassActionToolbar } from '../chrome/GlassActionToolbar';
import {
  buildCreateOverflowMenu,
  type CreateOverflowAction,
  type CreateOverflowMenuState,
} from './create-overflow-menu';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { useTheme } from '../../providers/theme-provider';
import { topBarFor } from '../../theme/top-bar';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { selectByVariant } from '../../theme/variants';
import type { DraftStatusView } from './draft-status-view';
import { useDraftStatusAnnouncement } from './CreateDraftStatusRow';
import { useRateLimitedAnnouncer } from './use-rate-limited-announcer';
import { deriveNextButtonView } from './save-button-view';
import type { SaveButtonState } from './use-create-climb-screen';

type CreateDrawerHeaderProps = {
  /** The climb's name, or "New climb" while it has none. */
  title: string;
  /** The save status under the title: where the work is, or what Next waits for. */
  status: DraftStatusView | null;
  onClose: () => void;
  /** Editor state the overflow (⋯) menu builds its rows from. */
  overflow: CreateOverflowMenuState;
  onSelectOverflowAction: (action: CreateOverflowAction) => void;
  saveState: SaveButtonState;
  onNext: () => void;
  /** False until the climb has a start and a finish (and no lost holds are up). */
  climbReady: boolean;
};

/**
 * Step 1's top bar: the X on the left, the climb's name with its save status
 * under it in the centre, then the overflow menu in its own glass circle and the
 * brand Next capsule. The name is typed on step 2 (Details), so this bar never
 * holds a text field.
 */
export const CreateDrawerHeader = memo(function CreateDrawerHeader({
  title,
  status,
  onClose,
  overflow,
  onSelectOverflowAction,
  saveState,
  onNext,
  climbReady,
}: CreateDrawerHeaderProps) {
  const { t } = useTranslation('climbs');
  const { systemColors, brandColors, variant } = useTheme();
  const actionSize = topBarFor(variant).iconTarget;
  const glassCircle = selectByVariant(variant, { liquidGlass: true, material: false });
  // The status line moved here from under the tools; it keeps its own voice so
  // a change in "is my work safe" is still spoken once.
  const announce = useRateLimitedAnnouncer();
  const statusText = useDraftStatusAnnouncement(status, announce);
  const titleText = useCappedTextProps('headline', CHROME_LABEL_MAX_FONT_SCALE);
  const statusLine = useCappedTextProps('caption1', CHROME_LABEL_MAX_FONT_SCALE);

  const overflowRows = useMemo(() => buildCreateOverflowMenu(overflow, t), [overflow, t]);
  // The menu reports a position; the rows carry what that position means, so a
  // state that drops a row (Woods, or a boulder with no frame to delete) can
  // never shift a tap onto the wrong action. Disabled rows are refused here too.
  const handleSelectOverflowIndex = useCallback(
    (index: number) => {
      const row = overflowRows[index];
      if (!row || row.disabled) {
        return;
      }
      onSelectOverflowAction(row.action);
    },
    [overflowRows, onSelectOverflowAction],
  );

  const next = deriveNextButtonView(saveState, t, climbReady);
  const resolveStatusColor = () => {
    if (status?.tone === 'error') {
      return brandColors.error;
    }
    return status?.tone === 'warning' ? brandColors.warning : undefined;
  };
  const statusColor = resolveStatusColor();

  const menu = (
    <AppMenu
      iconName="more"
      iconAppearance={glassCircle ? 'plain' : undefined}
      actions={overflowRows}
      onSelectIndex={handleSelectOverflowIndex}
      accessibilityLabel={t('mobile.create.routeMenu.open')}
      style={[styles.overflow, { width: actionSize, height: actionSize }]}
    />
  );

  return (
    <SheetTopBarLayout
      leading={
        <SheetTopBarLeadingButton
          kind="close"
          onPress={onClose}
          accessibilityLabel={t('mobile.create.actions.close')}
          accessibilityHint={t('mobile.create.actions.closeHint')}
        />
      }
      center={
        <LargeContentViewer title={statusText ? `${title}\n${statusText}` : title} style={styles.words}>
          <Text
            variant="headline"
            {...titleText}
            numberOfLines={1}
            accessibilityRole="header"
            style={[titleText.style, styles.centred]}
          >
            {title}
          </Text>
          {/* One line whatever the locale: it shrinks before it wraps, so the
            pinned top bar's height never changes. */}
          {statusText ? (
            <Text
              testID="create-header-status"
              variant="caption1"
              {...statusLine}
              color={statusColor ?? systemColors.secondaryLabel}
              style={[statusLine.style, styles.centred, styles.subtitle]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              accessibilityLiveRegion="none"
            >
              {statusText}
            </Text>
          ) : null}
        </LargeContentViewer>
      }
      trailing={
        <>
          {glassCircle ? (
            <GlassActionToolbar actionCount={1} actionSize={actionSize}>
              {menu}
            </GlassActionToolbar>
          ) : (
            menu
          )}
          <SheetTopBarTrailingButton
            label={next.label}
            accessibilityLabel={next.accessibilityLabel}
            onPress={onNext}
            disabled={next.disabled}
            icon={next.icon ?? undefined}
            accessibilityHint={next.accessibilityHint ?? undefined}
            kind="forward"
            prominent
          />
        </>
      }
    />
  );
});

const styles = StyleSheet.create({
  overflow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  // In a browser this view would grow to the length of its text and run over the actions.
  words: {
    maxWidth: '100%',
  },
  centred: {
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 2,
  },
});
