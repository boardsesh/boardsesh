import 'server-only';
import React from 'react';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import type { GymClaimViewerState } from '@boardsesh/analytics';
import type { BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import { deriveGymRowModel, isHiddenHomeWall, type GymFinderFilter, type GymModelContext } from '@boardsesh/gym-finder';
import { getPublicBackendHttpUrl } from '@/app/lib/backend-url';
import { getServerTranslation } from '@/app/lib/i18n/server';
import type { Locale } from '@/app/lib/i18n/config';
import I18nProvider from '@/app/components/providers/i18n-provider';
import LocaleLink from '@/app/components/i18n/locale-link';
import StoreInstallButtons, { type StoreButtonLabels } from '@/app/components/marketing/store-install-buttons';
import { themeTokens } from '@/app/theme/theme-config';
import { facetHeading, facetLead, facetLinkLabel, type FacetGymCounts } from '../directory-copy';
import { DIRECTORY_FACETS, FACET_BASE_PATHS, type DirectoryFacet, type DirectoryQuery } from '../directory-facets';
import GymDirectoryClaimLink from '../gym-directory-claim-link';
import GymDirectoryPagination from '../gym-directory-pagination';
import FinderAppLoader from './finder-app-loader';
import { gymFinderTranslate } from './finder-copy';
import FinderRowView from './finder-row';
import { rowViewProps } from './finder-render';
import { directoryFinderGym } from './newly-listed-model';

export type GymFinderPageInput = {
  facet: DirectoryFacet;
  query: DirectoryQuery;
  locale: Locale;
  /** One page of the directory query, newest first, board types already filtered for visibility. */
  gyms: GymDirectoryCard[];
  totalCount: number;
  facetCounts: FacetGymCounts;
  storeButtonLabels: StoreButtonLabels;
  claimSearchHref: string;
  viewerState: GymClaimViewerState;
  /** The board launch flags this render resolved: the finder's menus, filters and place card show no others. */
  visibilityFlags: BoardVisibilityFlags;
};

/**
 * The map's first filter, from the URL the server rendered: the facet's board,
 * or `?boardType=`, with the setup filters a one-board link carries. Degrees
 * (`?angle=`) are the directory's; the map has no degree filter.
 */
export function initialFinderFilter(query: DirectoryQuery): GymFinderFilter {
  const oneBoard = query.boardTypes.length === 1;
  return {
    boardTypes: query.boardTypes.length > 0 ? [...query.boardTypes] : undefined,
    layoutIds: oneBoard && query.layoutIds?.length ? [...query.layoutIds] : undefined,
    sizeIds: oneBoard && query.sizeIds?.length ? [...query.sizeIds] : undefined,
    multiBoardTypeOnly: query.multiBoardTypeOnly || undefined,
  };
}

const sectionHeadingSx = { fontWeight: themeTokens.typography.fontWeight.semibold, mb: 1 } as const;

/** One text per facet: the h1 and lead follow the map's filter once the climber changes it. */
function facetTexts(text: (facet: DirectoryFacet) => string): Record<DirectoryFacet, string> {
  return { all: text('all'), kilter: text('kilter'), moonboard: text('moonboard'), tension: text('tension') };
}

/**
 * `/gyms` and its facet routes behind `gym-finder-v2-web`: the full-viewport
 * map with the gym list in a floating panel (desktop) or a snap sheet (phone).
 *
 * The crawl contract is the server's half: the h1 and the lead, the board chips
 * as links, a "Newly listed gyms" list of real gym links with page links to 40,
 * and the cross links. The map, the "In this area" list and the place card are
 * the client's, and so is every distance (this HTML is shared at the edge).
 * Metadata, canonical and noindex rules are the directory's own and unchanged.
 */
export async function renderGymFinderPage({
  facet,
  query,
  locale,
  gyms,
  totalCount,
  facetCounts,
  storeButtonLabels,
  claimSearchHref,
  viewerState,
  visibilityFlags,
}: GymFinderPageInput) {
  const [{ t }, { t: finderT }] = await Promise.all([getServerTranslation('gyms'), getServerTranslation('gymFinder')]);
  const numberFormat = new Intl.NumberFormat(locale);
  const formatNumber = (value: number) => numberFormat.format(value);
  const searched = query.query.length > 0 || query.latitude !== null;
  // The panel's row model and format; no origin, so no distance (the HTML is shared).
  const translate = gymFinderTranslate(finderT);
  const context: GymModelContext = { origin: null, units: 'metric', locale, backendOrigin: getPublicBackendHttpUrl() };
  const rows = gyms
    .map((gym) => ({ uuid: gym.uuid, finderGym: directoryFinderGym(gym) }))
    .filter(({ finderGym }) => !isHiddenHomeWall(finderGym))
    .map(({ uuid, finderGym }) => ({ uuid, props: rowViewProps(deriveGymRowModel(finderGym, context), translate) }));

  return (
    <I18nProvider locale={locale} namespaces={['common', 'gyms', 'gymFinder']}>
      <FinderAppLoader
        facet={facet}
        locale={locale}
        viewerState={viewerState}
        searchedPlace={
          query.latitude !== null && query.longitude !== null ? { lat: query.latitude, lng: query.longitude } : null
        }
        serverQuery={query.query}
        initialFilter={initialFinderFilter(query)}
        titles={facetTexts((candidate) => facetHeading(t, candidate))}
        leads={facetTexts((candidate) => facetLead(t, candidate, facetCounts, formatNumber))}
        chipsLabel={t('finder.chipsLabel')}
        visibilityFlags={visibilityFlags}
      >
        <Box component="section" aria-labelledby="gym-finder-newly-listed" sx={{ mt: 3 }}>
          <Typography id="gym-finder-newly-listed" component="h2" variant="subtitle1" sx={sectionHeadingSx}>
            {searched
              ? t('results.heading', { count: totalCount, formattedCount: formatNumber(totalCount) })
              : t('finder.newlyListed')}
          </Typography>
          {rows.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('results.emptyBody')}
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {rows.map(({ uuid, props }) => (
                <li key={uuid}>
                  <FinderRowView {...props} />
                </li>
              ))}
            </Box>
          )}
          <GymDirectoryPagination facet={facet} query={query} totalCount={totalCount} />
        </Box>

        <Box component="section" sx={{ mt: 3 }}>
          <MuiLink component={LocaleLink} href="/gyms/new">
            {t('create.notListed')}
          </MuiLink>
        </Box>

        {rows.length > 0 && (
          <Box component="section" sx={{ mt: 3 }}>
            <GymDirectoryClaimLink viewerState={viewerState} href={claimSearchHref} />
          </Box>
        )}

        <Box component="section" sx={{ mt: 4 }}>
          <Typography component="h2" variant="subtitle1" sx={sectionHeadingSx}>
            {t('install.heading')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('install.body')}
          </Typography>
          <StoreInstallButtons placement="gyms-directory" labels={storeButtonLabels} align="start" appearance="plain" />
        </Box>

        <Box component="section" sx={{ mt: 4 }}>
          <Typography component="h2" variant="subtitle2" sx={sectionHeadingSx}>
            {t('links.heading')}
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {DIRECTORY_FACETS.filter((candidate) => candidate !== facet).map((candidate) => (
              <li key={candidate}>
                <MuiLink
                  component={LocaleLink}
                  href={FACET_BASE_PATHS[candidate]}
                  underline="hover"
                  sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
                >
                  {facetLinkLabel(t, candidate)}
                </MuiLink>
              </li>
            ))}
          </Box>
        </Box>
      </FinderAppLoader>
    </I18nProvider>
  );
}
