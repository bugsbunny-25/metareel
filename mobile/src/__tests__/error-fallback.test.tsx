import { render, screen, userEvent } from '@testing-library/react-native';

import { ErrorFallback } from '@/components/ErrorFallback';

let warnSpy: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  warnSpy.mockRestore();
});

test('shows the message and retries the route on "Try again"', async () => {
  const retry = jest.fn(() => Promise.resolve());
  const error = new Error('boom in TitleView');
  const user = userEvent.setup();

  // No SafeAreaProvider or other providers: the root boundary renders this
  // when they may be what failed.
  await render(<ErrorFallback error={error} retry={retry} />);

  expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
  expect(screen.getByText('boom in TitleView')).toBeOnTheScreen(); // __DEV__ in tests
  expect(warnSpy).toHaveBeenCalledWith('Screen failed to render', error);

  await user.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
