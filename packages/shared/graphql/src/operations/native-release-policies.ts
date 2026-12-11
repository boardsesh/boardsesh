import { gql } from 'graphql-request';
import type { NativeReleasePolicy, SetNativeReleasePolicyInput } from '@boardsesh/shared-schema/native-release-policy';

export type { NativeReleasePolicy, SetNativeReleasePolicyInput };

export const ADMIN_NATIVE_RELEASE_POLICIES = gql`
  query AdminNativeReleasePolicies {
    adminNativeReleasePolicies {
      platform
      nativeVersion
      bad
      firstFixedVersion
      reason
      setBy
      createdAt
      updatedAt
    }
  }
`;

export const ADMIN_SET_NATIVE_RELEASE_POLICY = gql`
  mutation AdminSetNativeReleasePolicy($input: SetNativeReleasePolicyInput!) {
    adminSetNativeReleasePolicy(input: $input) {
      platform
      nativeVersion
      bad
      firstFixedVersion
      reason
      setBy
      createdAt
      updatedAt
    }
  }
`;

export type AdminNativeReleasePoliciesQueryResponse = { adminNativeReleasePolicies: NativeReleasePolicy[] };
export type AdminSetNativeReleasePolicyMutationResponse = { adminSetNativeReleasePolicy: NativeReleasePolicy };
export type AdminSetNativeReleasePolicyMutationVariables = { input: SetNativeReleasePolicyInput };
