import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { useMyTitle } from '@/data/queries';

const mockGet = jest.fn();
jest.mock('@/auth/session', () => ({ api: { GET: (...args: unknown[]) => mockGet(...args) } }));

const notFound = () => ({ error: { error: 'not found' }, response: { status: 404, ok: false, statusText: 'Not Found' } });

// A title nobody has tracked 404s on /me/titles: that is an answer, not a
// failure to retry (the screen then says the title can't be found).
test('useMyTitle does not retry a 404', async () => {
  mockGet.mockImplementation(async () => notFound());
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = await renderHook(() => useMyTitle('movie', '1'), { wrapper });
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(mockGet).toHaveBeenCalledTimes(1);
  client.clear();
});
