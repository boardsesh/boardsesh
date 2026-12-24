import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import { ListRow } from '../ListRow';
import { PeopleCardRow } from './PeopleCard';

const AVATAR_SIZE = 36;

export type Person = { id: string; displayName: string | null; avatarUrl: string | null };

type PeopleActionRowProps<Climber extends Person> = {
  person: Climber;
  action: string;
  /** Read out for the action, with their name: the word alone is the same on every row. */
  actionLabel: string;
  disabled: boolean;
  isBusy: boolean;
  /** Keep it stable: every row draws again when it changes. */
  onAction: (person: Climber) => void;
};

function Row<Climber extends Person>({
  person,
  action,
  actionLabel,
  disabled,
  isBusy,
  onAction,
}: PeopleActionRowProps<Climber>) {
  const { t } = useTranslation('settings');
  const { displayName, avatarUrl } = person;
  return (
    <PeopleCardRow>
      <ListRow
        title={displayName?.trim() || t('privacy.climber')}
        showSeparator={false}
        leading={<Avatar uri={avatarUrl} name={displayName} size={AVATAR_SIZE} />}
        trailing={
          <Button
            title={action}
            accessibilityLabel={actionLabel}
            variant="text"
            size="small"
            disabled={disabled}
            loading={isBusy}
            onPress={() => onAction(person)}
          />
        }
      />
    </PeopleCardRow>
  );
}

/** One climber in a `PeopleCard`, with one thing to do about them. */
export const PeopleActionRow = memo(Row) as typeof Row;
