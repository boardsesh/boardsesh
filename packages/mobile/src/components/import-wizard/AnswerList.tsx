import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { AttemptProject } from '../../lib/attempts/types';
import { spacing } from '../../theme/tokens';
import { InsetGroupedCell, insetGroupedPosition, type InsetGroupedCellPosition } from '../InsetGroupedCell';

export type ListedAnswer = {
  id: string;
  /** Null for the answer that opens the climb picker. */
  climb: AttemptProject | null;
  /** Why the climb is offered, or the words of the other answer. */
  line: string;
};
type Cell = { answer: ListedAnswer; position: InsetGroupedCellPosition };
export type AnswerListProps = {
  answers: readonly ListedAnswer[];
  /** Stable. */
  renderAnswer: (answer: ListedAnswer) => ReactElement;
  /** What is asked. It scrolls with the answers. */
  head: ReactNode;
  paddingBottom: number;
};

/** Close to what the rows take, so that the video hardly moves once they are measured. */
const HEAD_HEIGHT = 64;
const ROW_HEIGHT = 80;
const keyOf = ({ answer }: Cell) => answer.id;
const typeOf = ({ answer }: Cell) => (answer.climb ? 'climb' : 'other');

/** The climbs to choose from, as one card. Each has a query and board art of its own, so only the ones in view are there. */
export function AnswerList({ answers, renderAnswer, head, paddingBottom }: AnswerListProps) {
  const [measured, setMeasured] = useState<number | null>(null);
  const cells = useMemo(
    () => answers.map((answer, index): Cell => ({ answer, position: insetGroupedPosition(index, answers.length) })),
    [answers],
  );
  const renderItem = useCallback(
    ({ item: { answer, position } }: { item: Cell }) => (
      <InsetGroupedCell position={position}>{renderAnswer(answer)}</InsetGroupedCell>
    ),
    [renderAnswer],
  );
  // The list needs a height of its own before it draws anything. Longer than the room there is, it scrolls.
  const height = measured ?? HEAD_HEIGHT + cells.length * ROW_HEIGHT + paddingBottom;
  return (
    <View style={[styles.list, { height }]}>
      <FlashList
        data={cells}
        renderItem={renderItem}
        keyExtractor={keyOf}
        getItemType={typeOf}
        contentContainerStyle={{ paddingBottom }}
        alwaysBounceVertical={false}
        onContentSizeChange={(_width, contentHeight) => setMeasured(contentHeight > 0 ? contentHeight : null)}
        ListHeaderComponent={<View style={styles.head}>{head}</View>}
        testID="check-climbs"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexShrink: 1 },
  head: { gap: spacing[3], paddingHorizontal: spacing[4], paddingTop: spacing[4], paddingBottom: spacing[3] },
});
