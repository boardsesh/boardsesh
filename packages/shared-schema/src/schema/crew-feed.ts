export const crewFeedTypeDefs = /* GraphQL */ `
  input CrewFeedInput {
    cursor: String
    limit: Int
    """
    IANA zone the per-setter day boundary is drawn in (e.g. "Australia/Sydney").
    A climb published at 23:00 local belongs to that local day, not to whatever
    UTC calls it. Defaults to UTC when absent or unrecognised.
    """
    timeZone: String
    """
    Opt in to CrewClimbGroupItem. Off by default: a client that predates the
    member has no fragment for it, so the item would arrive as a bare __typename
    and crash its feed list. An unasked client gets one CrewClimbItem per climb.
    """
    groupClimbs: Boolean
  }

  type CrewSessionItem {
    id: ID!
    occurredAt: String!
    session: SessionFeedItem!
  }

  type CrewClimbItem {
    id: ID!
    occurredAt: String!
    climb: ActivityFeedItem!
  }

  """
  Several climbs one setter published on one local day, newest first.

  Sent only when the client asked with CrewFeedInput.groupClimbs, and only for
  two or more climbs — a lone climb stays a CrewClimbItem. An unasked client
  gets one CrewClimbItem per climb instead, because a client that predates this
  member does not ignore it: with no fragment for it the item arrives as a bare
  __typename and its feed list throws on the missing payload.
  """
  type CrewClimbGroupItem {
    id: ID!
    "When the newest climb in the group was published."
    occurredAt: String!
    "At most 10, newest first. totalCount says how many there really are."
    climbs: [ActivityFeedItem!]!
    "Every climb in the group, including the ones past the 10-climb cap."
    totalCount: Int!
  }

  union CrewFeedItem = CrewSessionItem | CrewClimbItem | CrewClimbGroupItem

  type CrewFeedResult {
    items: [CrewFeedItem!]!
    cursor: String
    hasMore: Boolean!
  }
`;
