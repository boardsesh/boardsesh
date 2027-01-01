import { useTranslation } from 'react-i18next';
import { usePrivacySettings, useSetContentAudience } from '../../lib/graphql/hooks/use-privacy';
import { useConfirm } from '../../providers/dialog-provider';
import { audienceConfirmation } from '../privacy/privacy-settings-changes';
import type { LogAudience } from './audience';
import { AudienceChoice } from './AudienceChoice';
import { AudienceOfSends } from './AudienceOfSends';
import { DetailsSheet, type DetailsSheetProps } from './DetailsSheet';
import { StillStrip } from './StillStrip';
import { useAnswerScope } from './use-answer-scope';

/** Who can read the logs of the selected sends. This never changes video visibility. */
export default function AudienceSheet({ sends: all, opening, onEdited: _, saves, ...sheet }: DetailsSheetProps) {
  const { t } = useTranslation('video');
  const confirm = useConfirm();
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
  // The stills can change a saved log without going through the audience picker.
  const toggle = async (id: string) => {
    const change = scope.changeOnToggle(id);
    const picker = logOf.get(id)?.picker;
    if (change?.after === 'public' && (picker?.kind === 'log' || settings?.isPrivate)) {
      if (!change.before || change.before === 'unknown') {
        return;
      }
      const question = audienceConfirmation({ current: change.before, next: change.after, confirmPublic: true, t });
      if (question && !(await confirm(question))) {
        return;
      }
    }
    scope.toggle(id);
  };
  const ticked = sends.filter(({ id }) => scope.isTicked(id));
  const strip =
    sends.length > 1 ? (
      <StillStrip sends={sends} {...scope} canToggle={(id) => !isSaving && scope.canToggle(id)} onToggle={toggle} />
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
