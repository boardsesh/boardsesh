import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTheme } from '../../providers/theme-provider';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { audienceWord } from '../climb-videos/audience-word';
import { climbLine } from '../video-compare/climb-line';
import type { Audience } from './audience';
import type { VideoPostTarget } from './video-post-target';

type WhereItGoes = { target: VideoPostTarget; audience: Audience };

/** Which climb it is for and who will see it, for the page's bar. */
export function usePostHeading({ target, audience }: WhereItGoes): { title: string; subtitle: string | undefined } {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { climb, difficulty } = target;
  // One line, after the grade and the angle. The card below has the whole sentence.
  const who = {
    everyone: t('post.everyone'),
    followers: audienceWord('followers', t),
    'only-you': audienceWord('only_me', t),
    owner: audienceWord('only_me', t),
    wall: null,
    'like-log': null,
    unknown: null,
  };
  const line = climbLine({ ...climb, difficulty }, formatGrade, t);
  return { title: climb.name, subtitle: [line, who[audience]].filter(Boolean).join(' · ') || undefined };
}

type AudienceRowProps = WhereItGoes & {
  /** The log it goes on is what keeps others from watching. */
  isLikeLog?: boolean;
  /** Shows the picker under the list, or puts it away. Null where there is nothing to choose. */
  onPress?: (() => void) | null;
  isOpen?: boolean;
  disabled?: boolean;
  children?: ReactNode;
};

/** The same in a sentence, with who is in the video. `children` are rows above it in the same list. */
export function AudienceRow({
  target,
  audience,
  isLikeLog = false,
  onPress = null,
  isOpen = false,
  disabled = false,
  children,
}: AudienceRowProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const climb = target.climb.name;
  const who = {
    everyone: t('post.everyoneOn', { climb }),
    followers: t('post.followersOn', { climb }),
    wall: t('post.wall'),
    owner: t('post.owner', { climb }),
    'only-you': t('post.onlyYouOn', { climb }),
    'like-log': t('post.likeLog', { climb }),
    unknown: t('post.climbers', { climb }),
  }[audience];
  const isOnlyYou = audience === 'only-you' || audience === 'owner';
  const more = [isLikeLog ? t('post.sameAsLog') : null, isOnlyYou ? null : t('post.people')].filter(Boolean).join(' ');
  const content = (
    <>
      <View style={insetGroupedRowStyles.leading}>
        <Icon name={isOnlyYou ? 'lock' : 'people'} size={22} color={systemColors.secondaryLabel} />
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body">{who}</Text>
        {more ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {more}
          </Text>
        ) : null}
      </View>
    </>
  );
  return (
    <InsetGroupedList>
      {children}
      {onPress ? (
        <PressableSurface
          testID="post-audience"
          accessibilityRole="button"
          accessibilityLabel={[who, more].filter(Boolean).join(' ')}
          accessibilityHint={t('post.changeWho')}
          accessibilityState={{ expanded: isOpen }}
          onPress={onPress}
          disabled={disabled}
          feedback="opacity"
          style={insetGroupedRowStyles.row}
        >
          {content}
          <Icon name={isOpen ? 'chevron.up' : 'chevron.down'} size={16} color={systemColors.tertiaryLabel} />
        </PressableSurface>
      ) : (
        <View style={insetGroupedRowStyles.row} accessible testID="post-audience">
          {content}
        </View>
      )}
    </InsetGroupedList>
  );
}
