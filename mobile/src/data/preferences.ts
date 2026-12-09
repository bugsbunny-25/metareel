import { ApiError, unwrap } from '@/api/client';
import { api } from '@/auth/session';
import { queryClient } from '@/query/client';

/** How often a stale PUT (412) is re-read and retried before giving up. */
const PUT_ATTEMPTS = 3;

/**
 * Changes some preferences and keeps the rest. PATCH merges the keys on the
 * server, so two devices changing different keys never overwrite each other
 * (`null` clears a key). A server older than PATCH (405) gets the old
 * read-then-PUT, guarded with If-Match: a save made in between turns the PUT
 * into a 412, and the edit is applied again to the fresh preferences.
 */
export async function updatePreferences(patch: Record<string, unknown>) {
  const r = await api.PATCH('/api/v1/me/preferences', { body: patch });
  const saved = r.response.status === 405 ? await putMerged(patch) : unwrap(r);
  queryClient.setQueryData(['preferences'], saved);
  return saved.preferences ?? {};
}

async function putMerged(patch: Record<string, unknown>) {
  for (let attempt = 1; ; attempt++) {
    const got = await api.GET('/api/v1/me/preferences');
    const current = unwrap(got).preferences ?? {};
    const etag = got.response.headers.get('ETag');
    const body = Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, v]) => v !== null));
    const put = await api.PUT('/api/v1/me/preferences', { body, params: { header: etag ? { 'If-Match': etag } : {} } });
    if (put.response.status !== 412) return unwrap(put);
    if (attempt >= PUT_ATTEMPTS) throw new ApiError(412, 'Your preferences changed on another device; try again.');
  }
}
