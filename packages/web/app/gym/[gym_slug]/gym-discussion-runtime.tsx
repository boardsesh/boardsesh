'use client';

import React from 'react';
import CommentSection from '@/app/components/social/comment-section';
import GymInteractionProviders from './gym-interaction-providers';
export default function GymDiscussionRuntime({ gymUuid, title }: { gymUuid: string; title: string }) {
  return (
    <GymInteractionProviders>
      <CommentSection entityType="gym" entityId={gymUuid} title={title} />
    </GymInteractionProviders>
  );
}
