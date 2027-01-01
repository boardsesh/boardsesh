import { useTranslation } from 'react-i18next';
import { usePrivacySettings, useSetContentAudience } from '../../lib/graphql/hooks/use-privacy';
import type { LogAudience } from './audience';
import { AudienceChoice } from './AudienceChoice';
import { AudienceOfSends } from './AudienceOfSends';
import { DetailsSheet, type DetailsSheetProps } from './DetailsSheet';
import { StillStrip } from './StillStrip';
import { useAnswerScope } from './use-answer-scope';

/** Who can watch, for the ticked sends. */
export default function AudienceSheet({ sends: all, opening, onEdited: _, saves, ...sheet }: DetailsSheetProps) {
  const { t } = useTranslation('video');
  // Every send has a log of its own, and that is what says who can watch.
  const sends = all.filter(({ place }) => place.picker);
  const logOf = new Map(
    sends.map(({ id, place }) => [id, { audience: place.log.audience, picker: place.picker }] as const),
  );
  const { data: settings } = usePrivacySettings();
  const { mutateAsync } = useSetContentAudience();
  const { save, isSaving, hasFailed } = saves;
  const scope = useAnswerScope<LogAudience>({
    opening,
    ids: sends.map(({ id }) => id),
    nowOf: (id) => logOf.get(id)?.audience ?? 'unknown',
    isSame: (one, other) => one === other,
    // There is no log that nobody has an answer for.
    without: (had) => had,
    // Saved on the log at once, so there is nothing here that leaving would throw away.
    apply: (changes) =>
      void save(
        changes.flatMap(([id, audience]) => {
          const picker = logOf.get(id)?.picker;
          if (!picker || audience === 'unknown') {
            return [];
          }
          if (picker.kind === 'new') {
            picker.privacy.chooseAudience(audience);
            return [];
          }
          const { uuid } = picker;
          const send = async () => {
            if (!settings) {
              throw new Error('No privacy settings yet');
            }
            const { privacyRevision } = settings;
            await mutateAsync({ entityType: 'tick', entityId: uuid, audience, privacyRevision });
          };
          return [{ uuid, audience, send }];
        }),
      ),
  });
  const ticked = sends.filter(({ id }) => scope.isTicked(id));
  const strip =
    sends.length > 1 ? (
      <StillStrip
        sends={sends}
        {...scope}
        canToggle={(id) => !isSaving && scope.canToggle(id)}
        onToggle={scope.toggle}
      />
    ) : null;
  return (
    <DetailsSheet title={t('yours.whoWatches')} strip={strip} {...sheet}>
      {strip ? (
        <AudienceOfSends
          logs={ticked.flatMap(({ id }) => logOf.get(id) ?? [])}
          isSaving={isSaving}
          hasFailed={hasFailed}
          onPick={scope.give}
        />
      ) : (
        <AudienceChoice picker={sends[0]?.place.picker ?? null} disabled={isSaving} />
      )}
    </DetailsSheet>
  );
}
