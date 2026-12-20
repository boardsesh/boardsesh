import { docs } from '../.source/server';
import { loader } from 'fumadocs-core/source';
import { docsLoaderOptions, publishedFiles } from './docs-loader';

const docsSource = docs.toFumadocsSource();
docsSource.files = publishedFiles(docsSource.files);

export const source = loader({ ...docsLoaderOptions, source: docsSource });
