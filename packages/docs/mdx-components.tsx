import { CodeSample } from './components/code-sample';
import { DeveloperAccess, PublishedDeveloperLink } from './components/developer-access';
import { ApiChangelog } from './components/api-changelog';
import { helpComponents } from './components/help';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    ...helpComponents,
    CodeSample,
    DeveloperAccess,
    PublishedDeveloperLink,
    ApiChangelog,
    ...components,
  };
}
export const useMDXComponents = getMDXComponents;
