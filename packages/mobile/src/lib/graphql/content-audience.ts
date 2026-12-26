import {
  GET_CONTENT_AUDIENCE,
  type PrivacyContentAudience,
  type PrivacyContentType,
} from '@boardsesh/graphql/operations/privacy';
import { getHttpClient } from './client';

/** Who can see something the climber made, and whether they can change that. */
export async function contentAudience(
  entityType: PrivacyContentType,
  entityId: string,
  signal?: AbortSignal,
): Promise<PrivacyContentAudience> {
  const answer = await getHttpClient().request<{ contentAudience: PrivacyContentAudience }>({
    document: GET_CONTENT_AUDIENCE,
    variables: { entityType, entityId },
    signal,
  });
  return answer.contentAudience;
}
