import { buildDocsUrl } from '@boardsesh/docs-links';
import BoardAppGuideLink from '@/app/components/marketing/board-app-guide-link';
import React from 'react';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { boardTypeLabel } from '@boardsesh/board-constants';
import { supportsStaticBoardRender } from '@boardsesh/board-config';
import { isBoardTypeVisible } from '@boardsesh/board-config/visibility';
import { approveMarketingDirectory } from '@/app/lib/marketing-document-cache.server';
import { getBoardDirectoryVisibility } from '@/app/lib/boards/board-visibility.server';
import { PageShell, PageSection } from '@/app/components/ui/page-shell';
import LocaleLink from '@/app/components/i18n/locale-link';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { createPageMetadata } from '@/app/lib/seo/metadata';
import StoreInstallButtons from '@/app/components/marketing/store-install-buttons';
import { getStoreButtonLabels } from '@/app/lib/store-button-labels.server';
import { localeHref } from '@/app/lib/i18n/locale-href';
import { WebsiteJourneyLink } from '@/app/components/marketing/website-journey-link';
import { compatibilityBoardSelected } from '@boardsesh/analytics';
import { resolveStaticAssetUrl } from '@/app/lib/static-asset-url';
import BoardLayoutRail from '@/app/boards/board-layout-rail';
import { getBoardGalleryLayouts } from '@/app/boards/board-gallery';
import styles from '@/app/boards/boards-gallery.module.css';

export async function generateMetadata() {
  const { t, locale } = await getServerTranslation(['website', 'common']);
  return createPageMetadata({
    title: t('common:footer.journeys.supportedBoards'),
    description: t('boardsDescription'),
    path: '/boards',
    locale,
  });
}

export default async function SupportedBoardsPage() {
  const [{ t, locale }, labels, { flags: visibilityFlags, shareable }] = await Promise.all([
    getServerTranslation('website'),
    getStoreButtonLabels(),
    getBoardDirectoryVisibility(),
  ]);
  if (shareable) {
    approveMarketingDirectory('/boards');
  }
  const visibleBoards = SUPPORTED_BOARDS.filter((board) => isBoardTypeVisible(board, visibilityFlags));
  return (
    <PageShell title={t('boardsTitle')} lead={t('boardsLead')} width="wide">
      <Box component="ul" role="list" className={styles.gallery}>
        {visibleBoards.map((board) => {
          const layouts = board !== 'spray' && supportsStaticBoardRender(board) ? getBoardGalleryLayouts(board) : [];
          const multipleLayouts = layouts.length > 1;
          const headingId = `board-${board}-title`;
          const boardLabel = boardTypeLabel(board);
          const figures = layouts.map((layout, index) => {
            const browseLabel = t('browseLayoutClimbs', { layout: layout.caption });
            return (
              <Box component="li" key={layout.layoutId} className={styles.layout}>
                <Box component="figure" className={styles.figure}>
                  <Box className={styles.stage}>
                    {/* Box consumes width/height as styling; native attributes preserve the image ratio in first HTML. */}
                    <img
                      src={resolveStaticAssetUrl(layout.src)}
                      width={layout.width}
                      height={layout.height}
                      alt={t('boardLayoutAlt', { board: boardLabel, layout: layout.caption })}
                      loading={board === 'kilter' && index === 0 ? 'eager' : 'lazy'}
                      fetchPriority={board === 'kilter' && index === 0 ? 'high' : undefined}
                      className={styles.image}
                    />
                  </Box>
                  <Typography component="figcaption" className={styles.caption}>
                    <MuiLink
                      component={LocaleLink}
                      href={layout.browseHref}
                      aria-label={t('browseLayoutClimbsForBoard', { label: browseLabel, board: boardLabel })}
                      locale={locale}
                      prefetch={false}
                      className={styles.browseLink}
                    >
                      {browseLabel}
                    </MuiLink>
                  </Typography>
                </Box>
              </Box>
            );
          });
          const renderBoardFigure = () => {
            if (board === 'spray') {
              return (
                <Box component="figure" className={styles.figure}>
                  <Box className={styles.stage}>
                    <img
                      src={resolveStaticAssetUrl('/images/help/spray-wall-photo.webp')}
                      width={1752}
                      height={2047}
                      alt={t('sprayGalleryAlt')}
                      loading="lazy"
                      className={styles.image}
                    />
                  </Box>
                  <Typography component="figcaption" className={styles.caption}>
                    {t('sprayGalleryCaption')}
                  </Typography>
                </Box>
              );
            }
            if (multipleLayouts) {
              return (
                <BoardLayoutRail
                  labelledBy={headingId}
                  previousLabel={t('previousLayouts', {
                    board: boardLabel,
                  })}
                  nextLabel={t('nextLayouts', {
                    board: boardLabel,
                  })}
                >
                  {figures}
                </BoardLayoutRail>
              );
            }
            if (figures.length > 0) {
              return (
                <Box
                  component="ul"
                  role="list"
                  sx={{
                    listStyle: 'none',
                    p: 0,
                    m: 0,
                  }}
                >
                  {figures}
                </Box>
              );
            }
            return null;
          };
          return (
            <Box
              component="li"
              id={board}
              key={board}
              className={styles.panel}
              data-board={board}
              data-layouts={multipleLayouts ? 'multiple' : 'single'}
            >
              <Typography component="h2" variant="h5" id={headingId} className={styles.heading}>
                {board === 'spray' ? t('sprayLabel') : boardLabel}
              </Typography>
              {renderBoardFigure()}
              <Box>
                <BoardAppGuideLink board={board} />
              </Box>
              {board === 'spray' && (
                <Box>
                  <WebsiteJourneyLink
                    href={localeHref('/spraywalls/find', locale)}
                    event={compatibilityBoardSelected(board, 'board-compat')}
                    underline="hover"
                    className={styles.action}
                  >
                    {t('findSprayWall')}
                  </WebsiteJourneyLink>
                </Box>
              )}
              <WebsiteJourneyLink
                href={
                  board === 'spray'
                    ? buildDocsUrl('help/spray-walls', locale)
                    : localeHref(
                        ['kilter', 'tension', 'moonboard'].includes(board)
                          ? `/gyms/${board}`
                          : `/gyms?boardType=${board}`,
                        locale,
                      )
                }
                event={compatibilityBoardSelected(board, 'board-compat')}
                underline="hover"
                className={styles.action}
              >
                {board === 'spray' ? t('sprayRoute') : t('findGyms', { board: boardLabel })}
              </WebsiteJourneyLink>
            </Box>
          );
        })}
      </Box>
      <PageSection title={t('freeApp')}>
        <StoreInstallButtons placement="board-compat" labels={labels} align="start" />
        <MuiLink component={LocaleLink} href="/bring-your-logbook" className={styles.action}>
          {t('importLink')}
        </MuiLink>
      </PageSection>
    </PageShell>
  );
}
