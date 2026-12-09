import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { GUIDE_SLUGS } from '@boardsesh/developer-docs';
import { DEVELOPER_DOCS_PUBLICATION, isPagePublished, type DeveloperDocsPublication } from './publication';

/** Remove only the owned compatibility files after Next exports its fixed params. */
export async function pruneUnavailableGuideExports(
  output: string,
  publication: DeveloperDocsPublication = DEVELOPER_DOCS_PUBLICATION,
): Promise<void> {
  if (isPagePublished(['developers'], publication)) {
    return;
  }
  await Promise.all(GUIDE_SLUGS.map((slug) => rm(join(output, 'developers', `${slug}.md`), { force: true })));
}
