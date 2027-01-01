import { ContentAudienceControl } from '../privacy/ContentAudienceControl';
import { PublicationAudiencePicker } from '../privacy/PublicationAudiencePicker';
import type { LogToPost } from './use-log-to-post';

/** This picker only changes who can read the log. */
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
      confirmPublishing
      defaultExpanded
    />
  ) : (
    <PublicationAudiencePicker privacy={picker.privacy} disabled={disabled} defaultExpanded />
  );
}
