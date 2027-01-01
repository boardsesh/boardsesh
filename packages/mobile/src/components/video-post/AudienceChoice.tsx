import { ContentAudienceControl } from '../privacy/ContentAudienceControl';
import { PublicationAudiencePicker } from '../privacy/PublicationAudiencePicker';
import type { LogToPost } from './use-log-to-post';

/** Who can see the log, and with it who can watch the video. The app's own picker, on the log itself. */
export function AudienceChoice({ picker, disabled }: { picker: LogToPost['picker']; disabled: boolean }) {
  if (!picker) {
    return null;
  }
  return picker.kind === 'log' ? (
    <ContentAudienceControl
      key={picker.uuid}
      entityType="tick"
      entityId={picker.uuid}
      disabled={disabled}
      defaultExpanded
    />
  ) : (
    <PublicationAudiencePicker privacy={picker.privacy} disabled={disabled} defaultExpanded />
  );
}
