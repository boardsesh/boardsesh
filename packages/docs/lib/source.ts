import { createElement, Fragment } from 'react';
import { docs } from '../.source/server';
import { loader } from 'fumadocs-core/source';
import { isPagePublished } from './publication';
import { i18n } from './i18n';

const docsSource = docs.toFumadocsSource();
docsSource.files = docsSource.files.filter((file) => isPagePublished(file.path.split('/')));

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
const OVERVIEW_PAGE = /^(help|developers|api|api\/rest|api\/partner)\/index(\.[\w-]+)?\.mdx?$/;
/** Generated operation titles end in "(GET /v1/me)"; the sidebar shows a method badge instead. */
const OPERATION_SUFFIX = /\s*\((GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE) [^)]+\)$/;

export const source = loader({
  baseUrl: '/',
  source: docsSource,
  i18n,
  pageTree: {
    transformers: [
      {
        file(node, filePath) {
          if (!filePath) return node;
          if (OVERVIEW_PAGE.test(filePath)) {
            return { ...node, name: OVERVIEW_LABELS[this.locale ?? 'en'] ?? OVERVIEW_LABELS.en };
          }
          const method = typeof node.name === 'string' ? OPERATION_SUFFIX.exec(node.name)?.[1] : undefined;
          if (!method || typeof node.name !== 'string') return node;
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
        },
      },
    ],
  },
});
