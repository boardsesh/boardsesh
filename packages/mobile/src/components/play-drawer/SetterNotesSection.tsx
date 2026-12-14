import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { getDisplayDescription } from '@boardsesh/shared-schema';
import { CollapsibleSection } from '../CollapsibleSection';
import { Text } from '../Text';
import { spacing } from '../../theme/tokens';

type SetterNotesSectionProps = {
  /** The raw `board_climbs.description` as it came off the wire. */
  description: string | null | undefined;
  contentEnabled?: boolean;
  onHeaderLayout?: (height: number) => void;
  onToggle?: (expanded: boolean) => void;
};

/**
 * The setter's own notes on a climb — the text typed into the create form's
 * description field, which until #4494 was stored and never shown anywhere.
 *
 * Renders nothing at all when there is nothing to say: `getDisplayDescription`
 * strips Aurora's `No match\n` marker line and drops a description that is only
 * a restatement of "no match" (the header's no-match glyph already says that).
 *
 * The text is user-written, so it goes on screen verbatim — never through `t()`.
 */
export function SetterNotesSection({
  description,
  contentEnabled = true,
  onHeaderLayout,
  onToggle,
}: SetterNotesSectionProps) {
  const { t } = useTranslation('climbs');
  const notes = getDisplayDescription(description);

  if (!notes) {
    return null;
  }
  // Collapsed, the header shows the first line the setter wrote: often the beta itself.
  const firstLine =
    notes
      .split('\n')
      .find((line) => line.trim())
      ?.trim() ?? null;

  // `persistKey` is deliberately climb-agnostic, like every sibling section here
  // (logbook, community, similarClimbs): collapsing the notes is a standing
  // "I don't want to see these" preference, not a per-climb one.
  return (
    <CollapsibleSection
      title={t('mobile.setterNotes.title')}
      summary={firstLine}
      defaultExpanded
      persistKey="setterNotes"
      onHeaderLayout={onHeaderLayout}
      onToggle={onToggle}
    >
      {contentEnabled && (
        <Text variant="subheadline" style={styles.notes} selectable>
          {notes}
        </Text>
      )}
    </CollapsibleSection>
  );
}

const styles = StyleSheet.create({
  notes: {
    paddingBottom: spacing[1],
  },
});
