import { render, screen, userEvent } from '@testing-library/react-native';

import NotFound from '@/app/+not-found';

const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ router: { replace: (...a: unknown[]) => mockReplace(...a) } }));
jest.mock('@/query/client', () => ({ queryClient: {} }));

test('a link to nowhere says so and leads to Tonight', async () => {
  const user = userEvent.setup();
  await render(<NotFound />);
  expect(screen.getByRole('header', { name: 'Page not found' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Go to Tonight' }));
  expect(mockReplace).toHaveBeenCalledWith('/');
});
