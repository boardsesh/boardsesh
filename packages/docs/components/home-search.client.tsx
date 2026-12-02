'use client';

import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { Search } from 'lucide-react';
import styles from './home.module.css';

/** A large search field on the home page that opens the same dialog as the sidebar. */
export function HomeSearchButton({ label }: { label: string }) {
  const { setOpenSearch } = useSearchContext();
  return (
    <button type="button" className={`not-prose ${styles.search}`} onClick={() => setOpenSearch(true)}>
      <Search aria-hidden="true" className={styles.searchIcon} />
      <span className={styles.searchLabel}>{label}</span>
      <kbd className={styles.searchKey}>⌘K</kbd>
    </button>
  );
}
