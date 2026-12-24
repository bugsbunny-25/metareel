import { render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { NavBar, NavItem, NavSearch } from '@/layout/TabBar';
import { subscribeTabScrollToTop } from '@/layout/tab-scroll';

const mockSearch = jest.fn();

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 24, left: 0, right: 0 } };

function Bar({ rail, focused }: { rail: boolean; focused: string }) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <NavBar rail={rail}>
        <NavItem rail={rail} tabName="(home)" label="Tonight" icon="tonight" isFocused={focused === '(home)'} />
        <NavItem rail={rail} tabName="(tv)" label="TV" icon="tv" isFocused={focused === '(tv)'} />
        <NavSearch rail={rail} isFocused={focused === '(search)'} onPress={mockSearch} />
      </NavBar>
    </SafeAreaProvider>
  );
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('the floating bar shows only the selected tab’s name, and keeps every name for screen readers', async () => {
  await render(<Bar rail={false} focused="(home)" />);
  expect(screen.getByText('Tonight')).toBeOnTheScreen();
  expect(screen.queryByText('TV')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Tonight', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'TV', selected: false })).toBeOnTheScreen();
});

test('the rail names every tab', async () => {
  await render(<Bar rail focused="(home)" />);
  expect(screen.getByText('Tonight')).toBeOnTheScreen();
  expect(screen.getByText('TV')).toBeOnTheScreen();
});

test.each([false, true])('search is the last tab, and goes to its field when tapped again (rail: %s)', async (rail) => {
  mockSearch.mockClear();
  const again = jest.fn();
  const off = subscribeTabScrollToTop('(search)', again);
  const view = await render(<Bar rail={rail} focused="(home)" />);
  const user = userEvent.setup();
  await user.press(screen.getByRole('tab', { name: 'Discover and search', selected: false }));
  expect(mockSearch).toHaveBeenCalledTimes(1);
  expect(again).not.toHaveBeenCalled();
  await view.rerender(<Bar rail={rail} focused="(search)" />);
  await user.press(screen.getByRole('tab', { name: 'Discover and search', selected: true }));
  expect(again).toHaveBeenCalledTimes(1);
  off();
});

test('tapping the selected tab scrolls it to the top', async () => {
  const onTop = jest.fn();
  const off = subscribeTabScrollToTop('(tv)', onTop);
  await render(<Bar rail={false} focused="(tv)" />);
  const user = userEvent.setup();
  await user.press(screen.getByRole('tab', { name: 'Tonight' }));
  expect(onTop).not.toHaveBeenCalled();
  await user.press(screen.getByRole('tab', { name: 'TV' }));
  expect(onTop).toHaveBeenCalledTimes(1);
  off();
});
