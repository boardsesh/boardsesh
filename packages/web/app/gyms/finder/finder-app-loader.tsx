'use client';

import dynamic from 'next/dynamic';

/**
 * The finder as its own chunk. A client component a server page imports joins
 * that route's first-load scripts whether or not it renders, so a static import
 * would make claim mode (`/gyms?claim=1`, the list page) download the whole
 * finder too. Behind `dynamic` it is still server-rendered, and its chunk loads
 * only on a page that renders it.
 */
const FinderAppLoader = dynamic(() => import('./finder-app'));

export default FinderAppLoader;
