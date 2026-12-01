import type { TFunction } from 'i18next';
import { PUBLIC_API_CHANGELOG } from '@boardsesh/public-api';
import {
  GUIDE_SECTIONS,
  GUIDE_SLUGS,
  EXAMPLE_URL,
  guideCode,
  OPENAPI_URL,
  type GuideSlug,
} from '@boardsesh/developer-docs';

export function guideDocument(slug: GuideSlug, t: TFunction): string {
  const parts = [`# ${t(`guides.${slug}.title`)}`, t(`guides.${slug}.description`)];
  for (const section of GUIDE_SECTIONS[slug]) {
    parts.push(`## ${t(`guides.${slug}.${section}.title`)}`, t(`guides.${slug}.${section}.body`));
    const code = guideCode(slug, section);
    if (code) parts.push(`\`\`\`sh\n${code}\n\`\`\``);
  }
  if (slug === 'changelog') {
    for (const entry of PUBLIC_API_CHANGELOG)
      parts.push(`## ${entry.date}`, ...entry.changes.map((change) => `- ${change}`));
  }
  parts.push(
    `[${t('guides.labels.openapi')}](${OPENAPI_URL})`,
    `[${t('guides.labels.example')}](${EXAMPLE_URL})`,
    ...GUIDE_SLUGS.filter((other) => other !== slug).map(
      (other) => `[${t(`guides.${other}.title`)}](https://www.boardsesh.com/developers/${other}.md)`,
    ),
    `[${t('guides.labels.home')}](https://www.boardsesh.com/developers)`,
  );
  return `${parts.join('\n\n')}\n`;
}
