import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { GYM_NOTICE_MAX_LENGTH } from '../../lib/gym-notices/gym-notice-body';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import type { GymNoticeTrouble } from '../../lib/gym-notices/gym-notice-trouble';
import { spacing } from '../../theme/tokens';
import { CompFormScroll, CompTextField } from '../comp-setup/CompFormParts';
import { InlineSheetError } from '../InlineSheetError';
import { Text } from '../Text';
import { GymNoticeCard } from './GymNoticeCard';

export type GymNoticeComposerViewProps = {
  written: string;
  onWrite: (text: string) => void;
  /** Of what would go up, in the units the server counts. */
  length: number;
  isPosting: boolean;
  /** `offline`: nothing was sent. */
  trouble: GymNoticeTrouble | 'offline' | null;
  /** The one that is up. */
  notice: GymNotice | null;
  onReport: (notice: GymNotice) => void;
  onRemove: (notice: GymNotice) => void;
};

function useTroubleWords(): Record<NonNullable<GymNoticeComposerViewProps['trouble']>, string> {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  return {
    words: common('comment.refused.words'),
    link: t('mobile.gymNotice.post.trouble.link'),
    limit: t('mobile.gymNotice.post.trouble.limit'),
    noStaff: t('mobile.gymNotice.post.trouble.noStaff'),
    notStaff: t('mobile.gymNotice.post.trouble.notStaff'),
    off: t('mobile.gymNotice.post.trouble.off'),
    busy: common('comment.busy'),
    refused: t('mobile.gymNotice.post.trouble.refused'),
    failed: t('mobile.gymNotice.post.trouble.failed'),
    offline: t('mobile.gymNotice.post.trouble.offline'),
  };
}

/** Where a gym's staff write to their climbers. Cancel and Post are in the bar. */
export function GymNoticeComposerView({
  written,
  onWrite,
  length,
  isPosting,
  trouble,
  notice,
  onReport,
  onRemove,
}: GymNoticeComposerViewProps) {
  const { t } = useTranslation('boards');
  const troubleWords = useTroubleWords();
  const rules = [
    t('mobile.gymNotice.post.rules.where'),
    t('mobile.gymNotice.post.rules.one'),
    t('mobile.gymNotice.post.rules.days'),
    t('mobile.gymNotice.post.rules.limit'),
    t('mobile.gymNotice.post.rules.links'),
  ];
  return (
    <CompFormScroll testID="gym-notice-composer">
      <InlineSheetError message={trouble && troubleWords[trouble]} visible={trouble !== null} scope="gym-notice" />
      <CompTextField
        label={t('mobile.gymNotice.post.label')}
        placeholder={t('mobile.gymNotice.post.placeholder')}
        value={written}
        onChangeText={onWrite}
        multiline
        editable={!isPosting}
        counter={{ used: length, max: GYM_NOTICE_MAX_LENGTH, over: length > GYM_NOTICE_MAX_LENGTH }}
        testID="gym-notice-text"
      />
      {notice ? (
        <View style={styles.group}>
          <Text variant="headline" accessibilityRole="header">
            {t('mobile.gymNotice.post.upNow')}
          </Text>
          <GymNoticeCard notice={notice} onReport={onReport} onRemove={onRemove} />
        </View>
      ) : null}
      <View style={styles.group}>
        {rules.map((rule) => (
          <Text key={rule} variant="footnote" tone="secondary">
            {rule}
          </Text>
        ))}
      </View>
    </CompFormScroll>
  );
}

const styles = StyleSheet.create({ group: { gap: spacing[2] } });
