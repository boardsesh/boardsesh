import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { HighlightHostContext, type RegisterHighlightHost } from '../components/highlight-share/HighlightShareHost';
import { HighlightShareContext, type HighlightOutcome, type OpenHighlight } from '../hooks/use-highlight-share';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../lib/auth-store';
import { hasInstagramShareModule } from '../lib/instagram-share';

const HighlightShareSheet = lazy(() => import('../components/highlight-share/HighlightShareSheet'));

type Presenter = (sheet: ReactNode) => void;
type PendingShare = { present: Presenter; finish: (outcome: HighlightOutcome) => void };

export function HighlightShareProvider({ children }: { children: ReactNode }) {
  const [rootSheet, setRootSheet] = useState<ReactNode>(null);
  const pending = useRef<PendingShare | null>(null);
  const hosts = useRef(new Set<Presenter>());
  const register = useCallback<RegisterHighlightHost>((present) => {
    hosts.current.add(present);
    return () => {
      hosts.current.delete(present);
      if (pending.current?.present === present) {
        pending.current.finish('dismissed');
      }
    };
  }, []);
  const open = useCallback<OpenHighlight>((request) => {
    if (pending.current) {
      return Promise.resolve('dismissed');
    }
    return new Promise<HighlightOutcome>((resolve) => {
      const present = [...hosts.current].at(-1) ?? setRootSheet;
      const generation = captureAuthCredentialGeneration();
      const finish = (outcome: HighlightOutcome) => {
        if (pending.current?.finish !== finish) {
          return;
        }
        pending.current = null;
        present(null);
        resolve(isAuthCredentialGenerationCurrent(generation) ? outcome : 'dismissed');
      };
      pending.current = { present, finish };
      present(
        <Suspense fallback={null}>
          <HighlightShareSheet request={request} generation={generation} onFinish={finish} />
        </Suspense>,
      );
    });
  }, []);

  useEffect(() => {
    const dismiss = () => pending.current?.finish('dismissed');
    const unsubscribe = subscribeAuthCredentialGenerationChanges(dismiss);
    return () => {
      unsubscribe();
      dismiss();
    };
  }, []);

  return (
    <HighlightHostContext.Provider value={register}>
      <HighlightShareContext.Provider value={hasInstagramShareModule() ? open : null}>
        {children}
        {rootSheet}
      </HighlightShareContext.Provider>
    </HighlightHostContext.Provider>
  );
}
