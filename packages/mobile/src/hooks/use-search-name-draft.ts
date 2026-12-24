import { useCallback, useEffect, useRef, useState } from 'react';
import { visibleSearchTextNeedsSync } from '../lib/search-name';

type SearchNameDraftOptions = {
  /** The committed search term. */
  name: string;
  /** The term as typed but not yet committed, else the committed one. */
  readPendingName?: () => string;
};

/**
 * The text a filter sheet's name field shows. It keeps the raw text typed, so the
 * parent's delayed, trimmed commit does not strip a trailing space.
 *
 * A name set from outside (board switch, recent search, name token) re-seeds the
 * field. The climber's own commit does not: it can render after a newer key, and
 * writing it back would drop that key (#9010).
 */
export function useSearchNameDraft({ name, readPendingName }: SearchNameDraftOptions) {
  const readPendingNameRef = useRef(readPendingName);
  readPendingNameRef.current = readPendingName;
  const [nameDraft, setDraftState] = useState(name);
  const nameDraftRef = useRef(nameDraft);
  const setNameDraft = useCallback((text: string) => {
    nameDraftRef.current = text;
    setDraftState(text);
  }, []);

  useEffect(() => {
    const newerNameWaiting = (readPendingNameRef.current?.() ?? name) !== name;
    if (!newerNameWaiting && visibleSearchTextNeedsSync(nameDraftRef.current, name)) {
      setNameDraft(name);
    }
  }, [name, setNameDraft]);

  return { nameDraft, nameDraftRef, setNameDraft };
}
