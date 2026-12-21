/**
 * A climber's own gym comp entry (epic #8916, docs/product/gym-comps.md,
 * "Joining a comp" and "Claiming an entry"). Everything here answers an empty
 * list, or is refused, while the `gym-comps` server flag is off.
 *
 * An entry linked to an account is the climber's consent for the comp's judges
 * to log their goes: once a category is over, each go that counts becomes a
 * tick in the climber's logbook, which they can edit or delete like any other.
 */
export const compEntriesTypeDefs = /* GraphQL */ `
  "The signed-in climber's own entry in one comp category."
  type MyCompEntry {
    compUuid: ID!
    categoryUuid: ID!
    entrantUuid: ID!
    divisionUuid: ID!
    "At most 16 characters."
    screenName: String!
    "Whether the name may show on the gym's screens. Without it they show a stand-in from the running order."
    nameConsent: Boolean!
    "From 1, contiguous inside the category."
    runningOrder: Int!
    status: CompEntrantStatus!
  }

  "A short-lived code a judge shows as a QR code, so the climber can claim the entry a host typed in for them."
  type CompEntryClaimToken {
    token: String!
    "ISO 8601. About 15 minutes after it was made."
    expiresAt: String!
  }

  input JoinCompInput {
    categoryUuid: ID!
    divisionUuid: ID!
    "1 to 16 characters."
    screenName: String!
    "Whether the climber agrees to show this name on the gym's screens."
    nameConsent: Boolean!
  }

  extend type Query {
    "The caller's own entries in a comp, in category order. Empty when signed out."
    myCompEntries(compUuid: ID!): [MyCompEntry!]!
  }

  extend type Mutation {
    """
    Join a comp category as yourself: one entry per category per account. Open
    while the comp is scheduled or live and the category is a draft, ready, or
    running with your division's first climb not yet lit. Joining lets the
    comp's judges log your goes into your logbook: once the category is over,
    every go that counts becomes a tick you can edit or delete.
    """
    joinComp(input: JoinCompInput!): MyCompEntry!

    """
    Leave a category before it starts: your entry is removed. Refused (CONFLICT)
    once it has started; after it is over you can delete its ticks from your
    logbook. False when you had no entry.
    """
    leaveComp(categoryUuid: ID!): Boolean!

    """
    Link an entry a host typed in to your account, with the code a judge showed
    you. Works before, during and after the comp. Claiming lets the comp's
    judges log your goes into your logbook, as joining does; a claim after the
    category is over writes them straight away. Refused when the entry already
    has an account or you already have an entry in that category.
    """
    claimCompEntry(token: String!): MyCompEntry!

    "Hosts and judges: a claim code for an entrant with no account yet."
    createCompEntryClaimToken(entrantUuid: ID!): CompEntryClaimToken!
  }
`;
