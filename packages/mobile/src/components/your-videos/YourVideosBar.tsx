import { useTranslation } from 'react-i18next';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import { SheetTopBar } from '../SheetTopBar';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

type YourVideosBarProps = {
  /** How many Save would save. */
  answered: number;
  /** Null while nothing is being selected. */
  selection: { number: number; postable: number; menu: CompareMenuAction[] } | null;
  /** Film, or import from Photos. */
  add: CompareMenuAction[];
  hasVideos: boolean;
  onClose: () => void;
  onSelect: () => void;
  onStopSelecting: () => void;
  onUndo: () => void;
  onSave: () => void;
  onPost: () => void;
};

/** Every action of the page. What it offers follows what the climber is doing: looking, answering or selecting. */
export function YourVideosBar({
  answered,
  selection,
  add,
  hasVideos,
  onClose,
  onSelect,
  onStopSelecting,
  onUndo,
  onSave,
  onPost,
}: YourVideosBarProps) {
  const { t } = useTranslation('video');
  if (selection) {
    const { number, postable, menu } = selection;
    return (
      <SheetTopBar
        title={t('attempts.selected', { number })}
        leading={{ kind: 'close', onPress: onStopSelecting }}
        trailingAccessory={
          <AppMenu
            iconName="more"
            accessibilityLabel={t('compare.options')}
            actions={menu}
            onSelectIndex={(index) => menu[index]?.onSelect()}
          />
        }
        trailing={{
          kind: 'forward',
          label: t('yours.post', { number: postable }),
          prominent: true,
          disabled: postable === 0,
          onPress: onPost,
        }}
      />
    );
  }
  if (answered > 0) {
    return (
      <SheetTopBar
        title={t('yours.title')}
        leading={{ kind: 'close', onPress: onClose }}
        trailingAccessory={
          <ChromeIconButton icon="undo" role="action" onPress={onUndo} accessibilityLabel={t('bulk.undo')} />
        }
        trailing={{ kind: 'forward', label: t('bulk.save', { number: answered }), prominent: true, onPress: onSave }}
      />
    );
  }
  return (
    <SheetTopBar
      title={t('yours.title')}
      leading={{ kind: 'close', onPress: onClose }}
      trailingAccessory={
        <AppMenu
          iconName="plus"
          accessibilityLabel={t('bulk.more')}
          actions={add}
          onSelectIndex={(index) => add[index]?.onSelect()}
        />
      }
      trailing={hasVideos ? { kind: 'forward', label: t('yours.select'), onPress: onSelect } : undefined}
    />
  );
}
