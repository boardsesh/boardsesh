import { ScrollView, StyleSheet } from 'react-native';
import type { PublicUserProfile } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { PublicProfileHeaderBlock } from '../you/PublicProfileHeaderBlock';
import { useBlockClimber } from './use-block-climber';

/** The page of a climber this one blocks: who it is and Unblock, and nothing else of theirs. */
export function BlockedProfile({ profile }: { profile: PublicUserProfile }) {
  const { systemColors } = useTheme();
  const { id, displayName = null, avatarUrl = null } = profile;
  const { words, isWorking, unblock } = useBlockClimber({ id, displayName, avatarUrl });
  return (
    <ScrollView
      style={{ backgroundColor: systemColors.background }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={styles.content}
      testID="public-profile-blocked"
    >
      <PublicProfileHeaderBlock
        // The answer from before the block can still have their numbers.
        profile={{ ...profile, canViewActivity: false }}
        instagramUrl={null}
        currentUserId={undefined}
        canFollow={false}
      />
      <EmptyState
        size="section"
        icon="blocked"
        title={words.youBlocked}
        body={words.body}
        actions={
          <Button
            title={words.unblock}
            variant="tonal"
            loading={isWorking}
            disabled={isWorking}
            onPress={() => void unblock()}
          />
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { paddingBottom: spacing[8] } });
