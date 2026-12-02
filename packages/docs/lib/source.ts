import { docs } from '../.source/server';
import { loader } from 'fumadocs-core/source';
import { isPagePublished } from './publication';
import { i18n } from './i18n';

const docsSource = docs.toFumadocsSource();
docsSource.files = docsSource.files.filter((file) => isPagePublished(file.path.split('/')));

export const source = loader({ baseUrl: '/', source: docsSource, i18n });
