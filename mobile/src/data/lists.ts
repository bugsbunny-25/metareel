import { ApiError, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { api, currentAccount } from '@/auth/session';
import { queryClient } from '@/query/client';

// Changes to your lists that need a connection: their names, order and being there at all. Titles
// in and out go through the outbox instead (lib/actions setInList).

type Lists = components['schemas']['UserListResponse'];
type Ref = components['schemas']['TitleRef'];


/** Why a change to a list didn't save: the server's reason, or that it couldn't be reached. */
export const listError = (e: unknown) => (e instanceof ApiError ? e.message : 'It needs a connection to your server.');

/** Puts the server's answer in place, unless someone else signed in meanwhile. */
function store(id: number, data: Lists, was: string | undefined) {
  if (currentAccount() !== was) return;
  queryClient.setQueryData(['list', id], data);
  void queryClient.invalidateQueries({ queryKey: ['lists'] });
}

export async function createList(name: string, title?: Ref) {
  const was = currentAccount();
  const r = unwrap(await api.POST('/api/v1/me/lists', { body: { name, numbered: true, ...(title ? { titles: [title] } : {}) } }));
  store(r.list.id, r, was);
  return r.list;
}

export async function updateList(id: number, body: components['schemas']['UpdateUserListInput']) {
  const was = currentAccount();
  store(id, unwrap(await api.PATCH('/api/v1/me/lists/{id}', { params: { path: { id } }, body })), was);
}

export async function deleteList(id: number) {
  const was = currentAccount();
  unwrap(await api.DELETE('/api/v1/me/lists/{id}', { params: { path: { id } } }));
  if (currentAccount() !== was) return;
  await queryClient.invalidateQueries({ queryKey: ['lists'] });
}

/** Saves a new order. It shows at once; refused, the order goes back to what it was and this throws. */
export async function orderList(id: number, titles: components['schemas']['UserListTitle'][]) {
  const was = currentAccount();
  const key = ['list', id];
  // A read already under way would bring the old order back.
  await queryClient.cancelQueries({ queryKey: key });
  const before = queryClient.getQueryData<Lists>(key);
  if (before) queryClient.setQueryData(key, { ...before, titles });
  try {
    store(id, unwrap(await api.PUT('/api/v1/me/lists/{id}/order', { params: { path: { id } }, body: { titles: titles.map((t) => ({ tmdb_kind: t.tmdb_kind, tmdb_id: t.tmdb_id })) } })), was);
  } catch (e) {
    if (currentAccount() === was) {
      queryClient.setQueryData(key, before);
      void queryClient.invalidateQueries({ queryKey: key });
    }
    throw e;
  }
}

/** Puts what you haven't started on the watchlist. Returns what was added. */
export async function listToWatchlist(id: number): Promise<Ref[]> {
  const was = currentAccount();
  const r = unwrap(await api.POST('/api/v1/me/lists/{id}/watchlist', { params: { path: { id } } }));
  if (currentAccount() === was) void queryClient.invalidateQueries();
  return r.added ?? [];
}
