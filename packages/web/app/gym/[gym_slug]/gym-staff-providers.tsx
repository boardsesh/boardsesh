'use client';
import React from 'react';
import { FeatureFlagsProvider } from '@/app/components/providers/feature-flags-provider';
import { EMPTY_FEATURE_FLAGS } from '@/app/flags';
import GymInteractionProviders from './gym-interaction-providers';
export default function GymStaffProviders({ children }: { children: React.ReactNode }) {
  return (
    <GymInteractionProviders>
      <FeatureFlagsProvider flags={EMPTY_FEATURE_FLAGS}>{children}</FeatureFlagsProvider>
    </GymInteractionProviders>
  );
}
