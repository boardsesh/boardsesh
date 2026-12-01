import defaultMdxComponents from 'fumadocs-ui/mdx';
import { helpComponents } from './components/help';
import type { MDXComponents } from 'mdx/types';
export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return { ...defaultMdxComponents, ...helpComponents, ...components };
}
export const useMDXComponents = getMDXComponents;
