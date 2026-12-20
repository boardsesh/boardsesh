import { createElement, Fragment } from 'react';
import type { Item } from 'fumadocs-core/page-tree';
import { DEVELOPER_DOCS_PUBLICATION, isPagePublished, type DeveloperDocsPublication } from './publication';
import { i18n } from './i18n';

/** The sidebar groups Help, Developers and API reference under their own labels, so
 * each group's landing page reads as its overview instead of repeating the label. */
const OVERVIEW_LABELS: Record<string, string> = {
  en: 'Overview',
  es: 'Resumen',
  fr: 'Présentation',
  de: 'Überblick',
  it: 'Panoramica',
  'zh-CN': '概览',
};
const OVERVIEW_PAGE = /^(help|developers|api\/rest|api\/partner)\/index(\.[\w-]+)?\.mdx?$/;
/** The API landing page sits in the Developers tab under "API reference", below the
 * developer overview, so a second "Overview" row would be ambiguous. It compares the APIs. */
const API_HUB_LABELS: Record<string, string> = {
  en: 'Which API to use',
  es: 'Qué API usar',
  fr: 'Quelle API utiliser',
  de: 'Welche API du brauchst',
  it: 'Quale API usare',
  'zh-CN': '选择哪个 API',
};
const API_HUB_PAGE = /^api\/index(\.[\w-]+)?\.mdx?$/;
/** Generated operation titles end in "(GET /v1/me)"; the sidebar shows a method badge instead. */
const OPERATION_SUFFIX = /\s*\((GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) [^)]+\)$/;

function sidebarLabel(this: { locale?: string }, node: Item, filePath?: string): Item {
  if (!filePath) {
    return node;
  }
  if (OVERVIEW_PAGE.test(filePath)) {
    return { ...node, name: OVERVIEW_LABELS[this.locale ?? 'en'] ?? OVERVIEW_LABELS.en };
  }
  if (API_HUB_PAGE.test(filePath)) {
    return { ...node, name: API_HUB_LABELS[this.locale ?? 'en'] ?? API_HUB_LABELS.en };
  }
  const method = typeof node.name === 'string' ? OPERATION_SUFFIX.exec(node.name)?.[1] : undefined;
  if (!method || typeof node.name !== 'string') {
    return node;
  }
  return {
    ...node,
    name: createElement(
      Fragment,
      null,
      createElement('span', { className: 'boardsesh-method', 'data-method': method }, method),
      ' ',
      node.name.replace(OPERATION_SUFFIX, ''),
    ),
  };
}

/** Loader options shared by the site and the page-tree test, which builds the same
 * sidebar from the files on disk because it cannot compile MDX. */
export const docsLoaderOptions = {
  baseUrl: '/',
  i18n,
  pageTree: { transformers: [{ file: sidebarLabel }] },
};

/** Drop developer pages and their meta files while the developer docs are unavailable. */
export function publishedFiles<File extends { path: string }>(
  files: File[],
  publication: DeveloperDocsPublication = DEVELOPER_DOCS_PUBLICATION,
): File[] {
  return files.filter((file) => isPagePublished(file.path.split('/'), publication));
}
