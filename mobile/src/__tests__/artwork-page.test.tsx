import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ArtworkPage, useArtworkPage } from '@/screens/artwork-page';

const mockOptions = jest.fn((_: object) => null);
jest.mock('expo-router', () => ({ useIsFocused: () => true, Stack: { Screen: (p: { options: object }) => mockOptions(p.options) } }));
jest.mock('@/layout/tab-bar-space', () => ({ useTabBarSpace: () => 0 }));
jest.mock('@/layout/root-header', () => ({ nativeRootHeader: true, useDetailScroll: () => ({}), useSideInsets: () => ({ paddingLeft: 62, paddingRight: 0 }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 62, right: 0 }) }));

function Page({ art, embedded }: { art: boolean; embedded?: boolean }) {
  const page = useArtworkPage(embedded);
  return (
    <ArtworkPage page={page} title="Heat" art={art}>
      <Text>{JSON.stringify([page.bar, page.above, page.bleed])}</Text>
    </ArtworkPage>
  );
}
const bar = () => screen.queryByTestId('page-bar', { includeHiddenElements: true });

describe('ArtworkPage', () => {
  it.each([
    [true, 0],
    [false, 1],
  ])('with artwork %s, the bar starts at opacity %s', async (art, opacity) => {
    await render(<Page art={art} />);
    expect(bar()).toHaveStyle({ opacity });
  });

  it('has the artwork cover the bar and the sides, and the name read out once', async () => {
    await render(<Page art />);
    expect(screen.getByText('[113,129,{"left":78,"right":16}]')).toBeOnTheScreen();
    expect(screen.queryByText('Heat')).toBeNull();
  });

  it('leaves the list’s own bar alone beside a list', async () => {
    mockOptions.mockClear();
    await render(<Page art embedded />);
    expect(bar()).toBeNull();
    expect(mockOptions).not.toHaveBeenCalled();
    expect(screen.getByText('[0,16,{"left":16,"right":16}]')).toBeOnTheScreen();
  });
});
