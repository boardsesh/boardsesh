import { asMarkdown } from 'fumadocs-core/server';
import { Callout } from 'fumadocs-ui/components/callout';
import { DEVELOPER_DOCS_PUBLICATION, isPagePublished } from '../lib/publication';
import type { ReactNode } from 'react';

/** Both publication states are authored and translated beside the page prose. */
export function DeveloperAccess({
  invitation,
  invitationTitle,
  open,
  openTitle,
  action,
}: {
  invitation: string;
  invitationTitle?: string;
  open?: string;
  openTitle?: string;
  action?: string;
}) {
  const markdown = asMarkdown();
  if (DEVELOPER_DOCS_PUBLICATION === 'unavailable') {
    return null;
  }
  const invitationOnly = DEVELOPER_DOCS_PUBLICATION === 'invitation';
  const title = invitationOnly ? invitationTitle : openTitle;
  const body = invitationOnly ? invitation : open;
  if (!body) {
    return null;
  }
  if (markdown) {
    return `\n\n${title ? `## ${title}\n\n` : ''}${body}${!invitationOnly && action ? `\n\n[${action}](https://www.boardsesh.com/developers/apps)` : ''}\n\n`;
  }
  return (
    <Callout title={title}>
      <p>{body}</p>
      {!invitationOnly && action ? <a href="https://www.boardsesh.com/developers/apps">{action}</a> : null}
    </Callout>
  );
}

export function PublishedDeveloperLink({
  href,
  introduction,
  children,
}: {
  href: string;
  introduction?: string;
  children: ReactNode;
}) {
  asMarkdown();
  if (!isPagePublished(['developers'])) {
    return null;
  }
  return (
    <>
      {introduction ? <p>{introduction}</p> : null}
      <a href={href}>{children}</a>
    </>
  );
}
