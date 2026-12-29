import { useCallback, useRef, useImperativeHandle } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import type { AppMenuHandle } from '../AppMenu.types';
import { Icon } from '../Icon';
import { MORE_BUTTON_GLYPH_SIZE, MORE_BUTTON_SIZE } from '../climb-row-more-button';
import { StaticPressableSurface } from '../PressableSurface';
import { ClimbMenu } from './ClimbMenu';
import type { ClimbListRowMenuProps } from './ClimbListRowMenu.types';

/**
 * Android/browser and rows without an ellipsis retain their native menu. The ⋮
 * is a plain button that opens the row's own hold menu beside itself, so a row
 * carries one menu, and on Android no Compose host until it is first opened.
 */
export function FallbackClimbListRowMenu(props: ClimbListRowMenuProps) {
  const { systemColors } = useTheme();
  const menuRef = useRef<AppMenuHandle | null>(null);
  const moreButtonRef = useRef<ViewInstance | null>(null);
  const currentMenuKeyRef = useRef(props.menuKey);
  currentMenuKeyRef.current = props.menuKey;
  const openMenu = useCallback(() => menuRef.current?.open(), []);
  const openFromMoreButton = useCallback(() => {
    const moreButton = moreButtonRef.current;
    if (!moreButton) {
      openMenu();
      return;
    }
    const menuKey = currentMenuKeyRef.current;
    moreButton.measureInWindow((left, top, width, height) => {
      if (menuKey === currentMenuKeyRef.current) {
        menuRef.current?.open({ x: left, y: top + height, width, height });
      }
    });
  }, [openMenu]);
  useImperativeHandle(props.ref, () => ({ open: openMenu }), [openMenu]);
  return (
    <>
      <ClimbMenu
        rows={props.rows}
        onPresented={props.onPresented}
        menuKey={props.menuKey}
        menuRef={menuRef}
        style={props.bodyStyle}
        liftPreview
        previewOverlayColor={props.previewOverlayColor}
      >
        {props.children}
      </ClimbMenu>
      {props.showMoreButton && props.rows.length > 0 ? (
        <View ref={moreButtonRef} testID="climb-row-more-button" style={props.moreButtonStyle}>
          <StaticPressableSurface
            onPress={openFromMoreButton}
            accessibilityRole="button"
            accessibilityLabel={props.accessibilityLabel}
            style={styles.moreButton}
          >
            <Icon name="more.vertical" size={MORE_BUTTON_GLYPH_SIZE} color={systemColors.secondaryLabel} />
          </StaticPressableSurface>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  moreButton: { width: MORE_BUTTON_SIZE, height: MORE_BUTTON_SIZE, alignItems: 'center', justifyContent: 'center' },
});
