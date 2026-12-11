export const partnerDeveloperEmailTypeDefs = /* GraphQL */ `
  type PartnerDeveloperEmailStatus {
    email: String!
    verified: Boolean!
  }
  extend type Query {
    partnerDeveloperEmailStatus: PartnerDeveloperEmailStatus!
  }
  extend type Mutation {
    """
    True when a confirmation email is on its way to the account's address (or
    looks that way: a mailbox that had its emails for the day gets no more, and
    the answer does not say so). False when the address is already confirmed,
    so nothing was sent.
    """
    requestPartnerDeveloperEmail: Boolean!
    confirmPartnerDeveloperEmail(token: String!): Boolean!
  }
`;
