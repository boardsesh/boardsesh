export const nativeReleasePoliciesTypeDefs = /* GraphQL */ `
  """
  Global-admin settings for native releases with a known issue.
  """
  type NativeReleasePolicy {
    platform: MobileStorePlatform!
    nativeVersion: String!
    bad: Boolean!
    firstFixedVersion: String
    reason: String
    setBy: ID
    createdAt: String!
    updatedAt: String!
  }

  input SetNativeReleasePolicyInput {
    platform: MobileStorePlatform!
    nativeVersion: String!
    bad: Boolean!
    firstFixedVersion: String
    reason: String
  }

  extend type Query {
    """
    All native-release policies, including cleared rows. Global admins only.
    """
    adminNativeReleasePolicies: [NativeReleasePolicy!]!
  }

  extend type Mutation {
    """
    Set or clear a native-release warning without deleting its record. Global admins only.
    """
    adminSetNativeReleasePolicy(input: SetNativeReleasePolicyInput!): NativeReleasePolicy!
  }
`;
