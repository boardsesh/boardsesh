import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { canRemove, type Trouble } from '../../lib/attempts/cant-play';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Text } from '../Text';
import { storyColors } from '../story-player/story-palette';
import { useCantPlay } from './use-cant-play';

type Props = {
  archive: Archive;
  attempt: Pick<Attempt, 'id' | 'link'>;
  code: LibraryErrorCode;
  /** Opens it once more. */
  again: () => void;
  /** Left out where the attempt can't be removed from. */
  onRemove?: () => void;
  disabled?: boolean;
};

function useWords(trouble: Trouble | null): { message: string; action: string | null } {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  switch (trouble) {
    case 'ask':
      return { message: t('linked.ask'), action: t('linked.continue') };
    case 'settings':
      return { message: t('linked.photosOff'), action: t('linked.openSettings') };
    case 'blocked':
      return { message: t('linked.photosBlocked'), action: null };
    case 'choose':
      return { message: t('linked.needsAccess'), action: t('linked.giveAccess') };
    case 'find':
      return { message: t('linked.find'), action: t('linked.findOne') };
    case 'gone':
      return { message: t('linked.gone'), action: t('linked.pickAgain') };
    case 'cloud':
      return { message: t('linked.inCloud'), action: t('linked.fetch') };
    case 'offline':
      return { message: t('linked.offline'), action: common('actions.retry') };
    case 'full':
      return { message: t('linked.full'), action: common('actions.retry') };
    default:
      return { message: t('linked.broken'), action: common('actions.retry') };
  }
}

type ViewProps = Pick<Props, 'onRemove' | 'disabled'> & {
  /** `null` until it is known what the phone lets us do. */
  trouble: Trouble | null;
  busy: boolean;
  /** What came of the last try. */
  notice: string | null;
  act: () => void;
};

/** In place of a linked video that can't play: why, and the way back to it. Always on the dark of the player. */
export function CantPlay({ onRemove, disabled, ...video }: Props) {
  return <CantPlayView {...useCantPlay(video)} onRemove={onRemove} disabled={disabled} />;
}

export function CantPlayView({ trouble, busy, notice, act, onRemove, disabled = false }: ViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { message, action } = useWords(trouble);
  const spoken = trouble ? (notice ?? message) : null;
  useEffect(() => {
    if (spoken) {
      announceQueued(spoken);
    }
  }, [spoken]);
  if (!trouble) {
    return <ActivityIndicator color={storyColors.label} accessibilityLabel={common('actions.loading')} />;
  }
  return (
    <View style={styles.panel}>
      <Text variant="body" color={storyColors.label} style={styles.words}>
        {message}
      </Text>
      {notice ? (
        <Text variant="subheadline" color={storyColors.secondaryLabel} style={styles.words}>
          {notice}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {action ? (
          <Button title={action} loading={busy} disabled={disabled || busy} onPress={act} testID="cant-play-action" />
        ) : null}
        {onRemove && canRemove(trouble) ? (
          <Button
            title={t('bulk.removeAction')}
            variant="text"
            role="destructive"
            disabled={disabled || busy}
            onPress={onRemove}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { alignItems: 'center', justifyContent: 'center', gap: spacing[3], padding: spacing[4] },
  words: { textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: spacing[2] },
});
