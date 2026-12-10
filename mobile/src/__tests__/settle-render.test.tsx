import { act, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { Text } from 'react-native';

import { MemoryStore, Outbox } from '@/offline/outbox';
import { episodeQueued, settleEpisodes } from '@/offline/settle';

// What the screens draw for one episode tick, render by render, with real
// TanStack Query and a real outbox: "watched|pending". The tick must go
// unwatched → pending → watched and never show unwatched-and-not-pending
// once tapped (F3: the episode flashing back before the refetch lands).
it('goes from pending straight to watched, with no render in between', async () => {
  let watched = false; // the server
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const outbox: Outbox = new Outbox(new MemoryStore(), async (op) => {
    await Promise.resolve();
    watched = true;
    await settleEpisodes(op, outbox.items(), (queryKey) => client.invalidateQueries({ queryKey }));
    return { status: 201 };
  });
  const seen: string[] = [];
  function Tick() {
    const show = useQuery({ queryKey: ['show', '1'], queryFn: async () => ({ watched }) });
    const pending = episodeQueued(useSyncExternalStore(outbox.subscribe, outbox.items), '1', 1, 1);
    if (show.data) seen.push(`${show.data.watched}|${pending}`);
    return <Text>{String(show.data?.watched)}</Text>;
  }
  await render(
    <QueryClientProvider client={client}>
      <Tick />
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  expect(seen.at(-1)).toBe('false|false');

  // Outside act() from here: act batches every update into one render and
  // would hide the in-between one this test is about.
  const actEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  try {
    outbox.enqueue({ kind: 'episodes', method: 'POST', path: '/x', label: 'S01 E01', meta: { show: '1', season: 1, episode: 1, scope: 'episode' } });
    await new Promise((r) => setTimeout(r, 10));
    await outbox.flush();
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = actEnv;
  }

  const after = seen.slice(seen.indexOf('false|true'));
  expect(after[0]).toBe('false|true');
  expect(after.at(-1)).toBe('true|false');
  expect(after).not.toContain('false|false');
  // The refetched data reaches the screen while the tick is still queued,
  // and only then does the item leave the queue.
  expect(after.indexOf('true|true')).toBeGreaterThan(0);
  expect(after.indexOf('true|true')).toBeLessThan(after.lastIndexOf('true|false'));
  client.clear();
});
