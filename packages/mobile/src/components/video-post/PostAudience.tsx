import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useTheme } from '../../providers/theme-provider';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import type { Audience } from './audience';
import type { VideoPostTarget } from './video-post-target';

type WhereItGoes = { target: VideoPostTarget; audience: Audience };

/** Which climb it is for and who will see it, for the page's bar. */
export function usePostHeading({ target, audience }: WhereItGoes): { title: string; subtitle: string | undefined } {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { climb, difficulty } = target;
  const who = { everyone: t('post.everyone'), followers: t('post.followers'), wall: null, owner: null, unknown: null };
  const line = climbLine({ ...climb, difficulty }, formatGrade, t);
  return { title: climb.name, subtitle: [line, who[audience]].filter(Boolean).join(' · ') || undefined };
}

/** The same in a sentence, with who is in the video. `children` are rows above it in the same list. */
export function AudienceRow({ target, audience, children }: WhereItGoes & { children?: ReactNode }) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const climb = target.climb.name;
  const who = {
    everyone: t('post.everyoneOn', { climb }),
    followers: t('post.followersOn', { climb }),
    wall: t('post.wall'),
    owner: t('post.owner', { climb }),
    unknown: t('post.climbers', { climb }),
  }[audience];
  return (
    <InsetGroupedList>
      {children}
      <View style={insetGroupedRowStyles.row} accessible testID="post-audience">
        <View style={insetGroupedRowStyles.leading}>
          <Icon name="people" size={22} color={systemColors.secondaryLabel} />
        </View>
        <View style={insetGroupedRowStyles.text}>
          <Text variant="body">{who}</Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {t('post.people')}
          </Text>
        </View>
      </View>
    </InsetGroupedList>
  );
}
