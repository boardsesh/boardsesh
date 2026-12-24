import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Side } from '@boardsesh/video-compare';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { Comparison, ComparisonChange } from '../../lib/video-compare/comparison';
import { readComparison, updateComparison, videoUri } from '../../lib/video-compare/comparison-store';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { CompareTopBar } from './CompareTopBar';
import { CompareView } from './CompareView';

type Opened = { comparison: Comparison; sources: Record<Side, string> };

async function openComparison(id: string | null, owner: string | undefined): Promise<Opened | null> {
  const comparison = id && owner ? await readComparison(id, owner) : null;
  const a = comparison ? videoUri(comparison.videos.a) : null;
  const b = comparison ? videoUri(comparison.videos.b) : null;
  return comparison && a && b ? { comparison, sources: { a, b } } : null;
}

export type CompareScreenProps = { id: string | null; startLiningUp?: boolean; onClose: () => void };

/** Opens a saved comparison and keeps what the climber changes. */
export function CompareScreen({ id, startLiningUp, onClose }: CompareScreenProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const insets = useSafeAreaInsets();
  const [opened, setOpened] = useState<Opened | 'loading' | 'missing'>('loading');

  const { userId, isLoading } = useStoredUserId(true);
  useEffect(() => {
    if (isLoading) {
      return;
    }
    let current = true;
    void openComparison(id, userId)
      .catch(() => null)
      .then((found) => {
        if (current) {
          setOpened(found ?? 'missing');
        }
      });
    return () => {
      current = false;
    };
  }, [id, userId, isLoading]);

  const change = useCallback(({ videos, ...next }: ComparisonChange) => {
    setOpened((shown) => {
      if (typeof shown === 'string') {
        return shown;
      }
      const { comparison: last } = shown;
      return { ...shown, comparison: { ...last, ...next, videos: { ...last.videos, ...videos } } };
    });
  }, []);
  const comparison = typeof opened === 'string' ? null : opened.comparison;
  useEffect(() => {
    if (comparison) {
      // What is on screen stays right if this fails. Only the next visit starts from the older one.
      updateComparison(comparison).catch(() => {});
    }
  }, [comparison]);

  const other = comparison?.other;
  const names = useMemo<Record<Side, string>>(
    () =>
      other?.kind === 'climber'
        ? { a: t('compare.you'), b: other.name ?? t('compare.otherClimber') }
        : { a: t('compare.firstTry'), b: t('compare.secondTry') },
    [other, t],
  );

  if (typeof opened === 'string') {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <CompareTopBar title={t('compare.title')} subtitle={null} menu={[]} onClose={onClose} />
        {opened === 'missing' ? (
          <View style={styles.missing}>
            <Text variant="body" color={storyColors.label} style={styles.missingText} accessibilityRole="alert">
              {t('compare.missing')}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }
  const { climb } = opened.comparison;
  const subtitle = [
    formatGrade(climb.difficulty, climb.boardName),
    climb.angle === null ? null : t('compare.angle', { angle: climb.angle }),
  ].filter((part) => part !== null);
  return (
    <CompareView
      comparison={opened.comparison}
      sources={opened.sources}
      names={names}
      title={climb.name}
      subtitle={subtitle.length > 0 ? subtitle.join(' · ') : null}
      onChange={change}
      onClose={onClose}
      startLiningUp={startLiningUp}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[8] },
  missingText: { textAlign: 'center' },
});
