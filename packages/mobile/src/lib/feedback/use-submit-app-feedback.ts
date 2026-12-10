import { Platform } from 'react-native';
import * as Application from 'expo-application';
import type { RefObject } from 'react';
import type { FeedbackMetadataReader } from './FeedbackMetadataCollector';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  SUBMIT_APP_FEEDBACK,
  type SubmitAppFeedbackMutationResponse,
  type SubmitAppFeedbackMutationVariables,
} from '@boardsesh/graphql/operations';
import type { SubmitAppFeedbackInput } from '@boardsesh/shared-schema';
import { getHttpClient } from '../graphql/client';
import { buildMobileFeedbackEnrichment } from './feedback-enrichment';
import { readMobileReleaseContext } from '../release-context';
import { requestReport } from '../graphql/request-report';
import { bugReportQueryKeys } from './bug-report-query-keys';

export type MobileSubmitAppFeedbackPayload = Omit<
  SubmitAppFeedbackInput,
  'platform' | 'appVersion' | 'boardName' | 'layoutId' | 'sizeId' | 'setIds' | 'angle' | 'context' | 'releaseContext'
>;

/**
 * The platform string every backend report/verdict payload carries. Exported so
 * the crowdsourced-QA verdict fills the same field the same way — one mapping,
 * so `web` can't creep in on one path and not the other.
 */
export function getMobilePlatform(): SubmitAppFeedbackInput['platform'] {
  if (Platform.OS === 'android') {
    return 'android';
  } else {
    if (Platform.OS === 'ios') {
      return 'ios';
    } else {
      return 'web';
    }
  }
}

/** `1.2.3 (45)` — the marketing version plus the build, as the backend shows it. */
export function getNativeAppVersion(): string | null {
  const nativeVersion = Application.nativeApplicationVersion;
  const nativeBuild = Application.nativeBuildVersion;
  if (nativeVersion && nativeBuild) {
    return `${nativeVersion} (${nativeBuild})`;
  }
  return nativeVersion ?? nativeBuild ?? null;
}

async function submitMobileAppFeedback(payload: SubmitAppFeedbackInput): Promise<boolean> {
  const variables: SubmitAppFeedbackMutationVariables = { input: payload };
  const response = await requestReport(
    (requestVariables: SubmitAppFeedbackMutationVariables) =>
      getHttpClient().request<SubmitAppFeedbackMutationResponse>(SUBMIT_APP_FEEDBACK, requestVariables),
    variables,
    'SubmitAppFeedbackInput',
  );
  return response.submitAppFeedback;
}

export function useSubmitMobileAppFeedback(readerRef: RefObject<FeedbackMetadataReader | null>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: MobileSubmitAppFeedbackPayload): Promise<boolean> => {
      const readMetadata = readerRef.current;
      if (!readMetadata) {
        return Promise.reject(new Error('Feedback metadata is not ready'));
      }
      // Read at mutation time, after screenshot upload. The bridge stays mounted
      // throughout submission, even if the reporter dismisses the native sheet.
      const enrichment = buildMobileFeedbackEnrichment(readMetadata());
      return submitMobileAppFeedback({
        ...payload,
        ...enrichment,
        platform: getMobilePlatform(),
        appVersion: getNativeAppVersion(),
        releaseContext: readMobileReleaseContext(),
      });
    },
    onSuccess: (_, payload) => {
      if (payload.source === 'shake-bug' || payload.source === 'drawer-bug') {
        void queryClient.invalidateQueries({ queryKey: bugReportQueryKeys.all });
      }
    },
  });
}
