import { buildDocsUrl } from '@boardsesh/docs-links';

/** The docs help topics the app links to. */
export type HelpTopic = 'spray-walls' | 'board-and-bluetooth' | 'share-your-gym';

/** Stable heading ids shared by every translation of a topic page. */
export type HelpSection = 'driving';

/**
 * A docs help page in the app's language. The shared builder maps en-US to en
 * and falls back to English for unsupported languages.
 */
export function buildHelpUrl(topic: HelpTopic, language: string | undefined): string {
  return buildDocsUrl(`help/${topic}`, language);
}

/** A topic heading, in the app's language, without a www redirect. */
export function buildHelpSectionUrl(topic: HelpTopic, section: HelpSection, language: string | undefined): string {
  return `${buildHelpUrl(topic, language)}#${section}`;
}
