/**
 * What climbers hear about a report on a climber or on an Instagram or TikTok link.
 *
 * What came of it is in the type, so these notices need no field of their own. An app
 * that is ahead of its server then never asks for a field that isn't there, which
 * would cost it the whole feed. An app that doesn't know a type shows its general line.
 */
export const reportNoticesTypeDefs = /* GraphQL */ `
  # Here and not in the main list, because the app has no words for them yet. Its test
  # wants words for every type in that list.
  extend enum NotificationType {
    "To everyone who reported a climber: we looked at it. Never what we did."
    climber_report_answered
    "To whoever added a link: we took it off. Never that somebody reported it."
    beta_link_taken_off
    "To everyone who reported a link: we took it off."
    beta_link_report_taken_off
    "To everyone who reported a link: it stays on, and they still don't see it."
    beta_link_report_left_on
  }
`;
