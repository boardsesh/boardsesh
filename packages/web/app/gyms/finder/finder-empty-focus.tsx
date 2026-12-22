'use client';

import React from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import MyLocationOutlined from '@mui/icons-material/MyLocationOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import { GYM_FINDER_COPY, copy, renderCopy, type FinderGym, type Translate } from '@boardsesh/gym-finder';
import { gymFinderRecentKey, type GymFinderRecent } from '@/app/lib/gym-finder-recents-db';
import { themeTokens } from '@/app/theme/theme-config';

/** Your gyms listed under an empty field at most, like the recents (the app's cap). */
export const MAX_YOUR_GYMS = 5;

type FinderEmptyFocusProps = {
  recents: readonly GymFinderRecent[];
  /** Your own gyms on the map (signed in); empty otherwise. */
  yourGyms: readonly FinderGym[];
  translate: Translate;
  onNearMe: () => void;
  onRecent: (recent: GymFinderRecent) => void;
  onGym: (gym: FinderGym) => void;
};

/**
 * What a focused, empty search field offers (verdict §2.3): Gyms near me, then
 * Recent, then Your gyms. Near me asks the browser for your location only when
 * clicked. A mouse press here keeps the focus in the field, so a row's click
 * lands before the list closes.
 */
export default function FinderEmptyFocus({
  recents,
  yourGyms,
  translate,
  onNearMe,
  onRecent,
  onGym,
}: FinderEmptyFocusProps) {
  const say = (key: Parameters<typeof copy>[0]) => renderCopy(copy(key), translate);
  return (
    <Box data-finder-empty-focus="" onMouseDown={(event) => event.preventDefault()}>
      <PickRow icon={<MyLocationOutlined />} title={say(GYM_FINDER_COPY.search.nearMe)} onPick={onNearMe} />
      {recents.length > 0 ? (
        <Section title={say(GYM_FINDER_COPY.search.recent)}>
          {recents.map((recent) => (
            <li key={gymFinderRecentKey(recent)}>
              <PickRow
                icon={<HistoryOutlined />}
                title={recent.kind === 'gym' ? recent.name : recent.label}
                onPick={() => onRecent(recent)}
              />
            </li>
          ))}
        </Section>
      ) : null}
      {yourGyms.length > 0 ? (
        <Section title={say(GYM_FINDER_COPY.search.yourGyms)}>
          {yourGyms.slice(0, MAX_YOUR_GYMS).map((gym) => (
            <li key={gym.slug}>
              <PickRow icon={<PlaceOutlined />} title={gym.name} detail={gym.locality} onPick={() => onGym(gym)} />
            </li>
          ))}
        </Section>
      ) : null}
    </Box>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box component="section" sx={{ mt: 1.5 }}>
      <Typography component="h2" variant="body2" color="text.secondary" sx={{ px: 1, mb: 0.5 }}>
        {title}
      </Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {children}
      </Box>
    </Box>
  );
}

function PickRow({
  icon,
  title,
  detail,
  onPick,
}: {
  icon: React.ReactElement;
  title: string;
  detail?: string | null;
  onPick: () => void;
}) {
  return (
    <ButtonBase
      onClick={onPick}
      sx={{
        display: 'flex',
        width: '100%',
        justifyContent: 'flex-start',
        textAlign: 'left',
        gap: 1.5,
        minHeight: 44,
        px: 1,
        py: 1,
        borderRadius: `${themeTokens.borderRadius.lg}px`,
        '&:hover': { backgroundColor: 'var(--semantic-hover)' },
      }}
    >
      <Box component="span" aria-hidden="true" sx={{ display: 'inline-flex', width: 32, color: 'text.secondary' }}>
        {icon}
      </Box>
      <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="span" sx={{ display: 'block' }}>
          {title}
        </Typography>
        {detail ? (
          <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
            {detail}
          </Typography>
        ) : null}
      </Box>
    </ButtonBase>
  );
}
