import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { fakePhone, launch, NOW } from '../../__tests__/task-fixture';
import { connectServerJobs, type ServerJobKind } from '../server-jobs';

/** The app with these kinds connected, a query cache to answer into, and a clock that both go by. */
export function watching(
  kinds: readonly ServerJobKind[],
  {
    owner = 'alex',
    phone = fakePhone(),
    maySave = () => true,
  }: { owner?: string | null; phone?: ReturnType<typeof fakePhone>; maySave?: () => boolean } = {},
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const clock = { at: NOW };
  const tasks = launch(phone, owner ?? undefined, maySave);
  const connect = () => connectServerJobs(queryClient, kinds, { tasks, now: () => clock.at });
  const leave = connect();
  return {
    queryClient,
    clock,
    phone,
    tasks,
    connect,
    leave,
    /** The server's answer to a query, a second after the one before. */
    answer: (queryKey: QueryKey, data: unknown) => {
      clock.at += 1000;
      queryClient.setQueryData(queryKey, data, { updatedAt: clock.at });
    },
    only: () => tasks.get(tasks.ids()[0] ?? ''),
  };
}
