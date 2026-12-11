'use client';
import React from 'react';
import GymInteractionProviders from './gym-interaction-providers';
export default function GymStaffProviders({ children }: { children: React.ReactNode }) {
  return <GymInteractionProviders>{children}</GymInteractionProviders>;
}
