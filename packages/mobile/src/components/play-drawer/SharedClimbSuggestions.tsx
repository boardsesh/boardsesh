import { useMemo } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Haptics from 'expo-haptics';
import type { Climb, SimilarClimb } from '@boardsesh/shared-schema';
import { fitsSharedClimb } from '../../lib/boards/shared-climb';
import { useSharedClimbSuggestions } from '../../lib/graphql/hooks/use-shared-climb-suggestions';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { Text } from '../Text';
import { SimilarClimbCards } from './SimilarClimbsSection';
import { buildClimbStub, rankSharedClimbSuggestions } from './similar-climbs-utils';

type Props = {
  climb: Climb;
  activeBoard: BoardConfig;
  onSelect: (climb: Climb) => void;
};

function previewClimb(candidate: SimilarClimb, board: BoardConfig): Climb {
  // Candidate stats were requested at this angle. SimilarClimb.angle itself
  // is the setter's angle, which must not replace the active wall's setting.
  return { ...buildClimbStub(candidate, board.boardName), angle: board.angle };
}

export function SharedClimbSuggestions({ climb, activeBoard, onSelect }: Props) {
  const { t } = useTranslation('session');
  const suggestions = useSharedClimbSuggestions(climb, activeBoard);
  const ranked = useMemo(() => {
    const matches = (suggestions ?? []).filter((candidate) =>
      fitsSharedClimb(previewClimb(candidate, activeBoard), activeBoard),
    );
    return rankSharedClimbSuggestions(climb, matches)
      .slice(0, 12)
      .map((candidate) => ({ climb: candidate, compatible: true }));
  }, [climb, activeBoard, suggestions]);

  if (!ranked.length) {
    return null;
  }

  function selectPreview(candidate: SimilarClimb) {
    const preview = previewClimb(candidate, activeBoard);
    if (fitsSharedClimb(preview, activeBoard)) {
      void Haptics.selectionAsync();
      onSelect(preview);
    }
  }

  return (
    <View>
      <Text variant="headline" accessibilityRole="header">
        {t('playView.sharedClimb.similar')}
      </Text>
      <SimilarClimbCards
        ranked={ranked}
        boardName={activeBoard.boardName}
        sizeId={activeBoard.sizeId}
        setIds={activeBoard.setIds}
        onPress={selectPreview}
      />
    </View>
  );
}
