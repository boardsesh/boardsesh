import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CompCategoryStatus, CompStatus } from '@boardsesh/graphql/operations/comps';
import { StatusPill, type StatusPillTone } from '../StatusPill';

const COMP_TONES: Record<CompStatus, StatusPillTone> = {
  draft: 'neutral',
  scheduled: 'positive',
  live: 'live',
  finished: 'neutral',
  cancelled: 'warning',
};

const CATEGORY_TONES: Record<CompCategoryStatus, StatusPillTone> = {
  draft: 'neutral',
  ready: 'positive',
  live: 'live',
  paused: 'warning',
  finished: 'neutral',
  published: 'neutral',
};

/** A comp's status beside its name. */
export const CompStatusPill = memo(function CompStatusPill({ status }: { status: CompStatus }) {
  const { t } = useTranslation('comps');
  return <StatusPill label={t(`status.${status}`)} tone={COMP_TONES[status]} />;
});

/** A category's status beside its name. */
export const CompCategoryStatusPill = memo(function CompCategoryStatusPill({ status }: { status: CompCategoryStatus }) {
  const { t } = useTranslation('comps');
  return <StatusPill label={t(`categoryStatus.${status}`)} tone={CATEGORY_TONES[status]} />;
});
