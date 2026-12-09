import { updatePreferences } from '@/data/preferences';

const mockApi = { GET: jest.fn(), PUT: jest.fn(), PATCH: jest.fn() };
const mockSetQueryData = jest.fn();
jest.mock('@/auth/session', () => ({
  get api() {
    return mockApi;
  },
}));
jest.mock('@/query/client', () => ({ queryClient: { setQueryData: (...a: unknown[]) => mockSetQueryData(...a) } }));

const res = (status: number, data?: object, etag?: string) => ({
  data: status < 300 ? data : undefined,
  error: status < 300 ? undefined : { error: `HTTP ${status}` },
  response: { ok: status < 300, status, statusText: '', headers: new Headers(etag ? { ETag: etag } : {}) },
});

beforeEach(() => {
  for (const f of Object.values(mockApi)) f.mockReset();
  mockSetQueryData.mockReset();
});

test('sends only the changed keys with PATCH, so other keys saved elsewhere survive', async () => {
  mockApi.PATCH.mockResolvedValue(res(200, { preferences: { services: [8], countries: ['DE'] } }));
  const saved = await updatePreferences({ services: [8] });
  expect(mockApi.PATCH).toHaveBeenCalledWith('/api/v1/me/preferences', { body: { services: [8] } });
  expect(mockApi.GET).not.toHaveBeenCalled();
  expect(mockApi.PUT).not.toHaveBeenCalled();
  expect(saved).toEqual({ services: [8], countries: ['DE'] });
  expect(mockSetQueryData).toHaveBeenCalledWith(['preferences'], { preferences: { services: [8], countries: ['DE'] } });
});

test('a PATCH error is thrown, not retried as a PUT', async () => {
  mockApi.PATCH.mockResolvedValue(res(400));
  await expect(updatePreferences({ bogus: 1 })).rejects.toMatchObject({ status: 400 });
  expect(mockApi.PUT).not.toHaveBeenCalled();
});

test('an older server without PATCH gets a PUT guarded by If-Match', async () => {
  mockApi.PATCH.mockResolvedValue(res(405));
  mockApi.GET.mockResolvedValue(res(200, { preferences: { countries: ['DE'], currency: 'EUR' } }, '"v1"'));
  mockApi.PUT.mockResolvedValue(res(200, { preferences: { countries: ['DE'], services: [8] } }));
  await updatePreferences({ services: [8], currency: null });
  expect(mockApi.PUT).toHaveBeenCalledWith('/api/v1/me/preferences', {
    body: { countries: ['DE'], services: [8] },
    params: { header: { 'If-Match': '"v1"' } },
  });
});

test('a stale PUT (412) is re-read and retried on the fresh preferences', async () => {
  mockApi.PATCH.mockResolvedValue(res(405));
  mockApi.GET.mockResolvedValueOnce(res(200, { preferences: { countries: ['DE'] } }, '"v1"')).mockResolvedValueOnce(
    res(200, { preferences: { countries: ['FR'] } }, '"v2"'),
  );
  mockApi.PUT.mockResolvedValueOnce(res(412)).mockResolvedValueOnce(res(200, { preferences: { countries: ['FR'], services: [8] } }));
  const saved = await updatePreferences({ services: [8] });
  expect(mockApi.PUT).toHaveBeenLastCalledWith('/api/v1/me/preferences', {
    body: { countries: ['FR'], services: [8] },
    params: { header: { 'If-Match': '"v2"' } },
  });
  expect(saved).toEqual({ countries: ['FR'], services: [8] });
});

test('gives up after repeated 412s', async () => {
  mockApi.PATCH.mockResolvedValue(res(405));
  mockApi.GET.mockResolvedValue(res(200, { preferences: {} }, '"v1"'));
  mockApi.PUT.mockResolvedValue(res(412));
  await expect(updatePreferences({ services: [8] })).rejects.toMatchObject({ status: 412 });
  expect(mockApi.PUT).toHaveBeenCalledTimes(3);
});
