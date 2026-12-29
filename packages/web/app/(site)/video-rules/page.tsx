import React from 'react';
import type { Metadata } from 'next';
import MuiLink from '@mui/material/Link';
import { CLIMB_VIDEO_RULES_PATH, CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import LocaleLink from '@/app/components/i18n/locale-link';
import { PageSection, PageShell, Prose, ProseList } from '@/app/components/ui/page-shell';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { createNoIndexMetadata } from '@/app/lib/seo/metadata';

/** The bullets of each section, in order, as keys under `videoRules.<section>`. */
const SECTIONS = [
  { section: 'post', items: ['climb', 'yours', 'people'] },
  { section: 'avoid', items: ['children', 'abuse', 'violence', 'details', 'agreed', 'taken', 'offTopic'] },
  { section: 'watch', items: ['everyone', 'account', 'wall', 'share', 'remove'] },
  { section: 'comments', items: ['read', 'rules', 'remove', 'report'] },
  { section: 'report', items: ['how', 'hide', 'who'] },
  { section: 'after', items: ['tell', 'again', 'delete', 'stop', 'wall'] },
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getServerTranslation('marketing');
  return createNoIndexMetadata({
    title: t('metadata.videoRules.title'),
    description: t('metadata.videoRules.description'),
    path: CLIMB_VIDEO_RULES_PATH,
    locale,
  });
}

/**
 * The rules a climber accepts in the app before their first video on a climb or their
 * first comment on one (`acceptClimbVideoRules`). When something in them changes that a
 * climber has to agree to, raise `CLIMB_VIDEO_RULES_VERSION` in the same change.
 */
export default async function VideoRulesPage() {
  const { t } = await getServerTranslation('marketing');
  return (
    <PageShell title={t('videoRules.title')} lead={t('videoRules.version', { version: CLIMB_VIDEO_RULES_VERSION })}>
      <PageSection>
        <Prose>{t('videoRules.intro')}</Prose>
        <Prose>{t('videoRules.opening')}</Prose>
      </PageSection>
      {SECTIONS.map(({ section, items }) => (
        <PageSection key={section} title={t(`videoRules.${section}.title`)}>
          <ProseList>
            {items.map((item) => (
              <li key={item}>{t(`videoRules.${section}.${item}`)}</li>
            ))}
            {section === 'watch' || section === 'report' ? (
              <li>
                {t(`videoRules.${section}.contact`)} {/* i18n-ignore-next-line -- contact email, not translated */}
                <MuiLink href="mailto:legal@boardsesh.com">legal@boardsesh.com</MuiLink>
              </li>
            ) : null}
          </ProseList>
        </PageSection>
      ))}
      <PageSection title={t('videoRules.rights.title')}>
        <Prose>{t('videoRules.rights.body')}</Prose>
        <Prose>
          <MuiLink component={LocaleLink} href="/privacy">
            {t('videoRules.rights.privacy')}
          </MuiLink>
        </Prose>
      </PageSection>
    </PageShell>
  );
}
