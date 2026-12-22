import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { PosterBoundary, usePosterTag } from '@/layout/PosterTransition';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));

function Tags({ id }: { id: string }) {
  const tag = usePosterTag();
  return (
    <>
      <Text testID={`${id}-trending`}>{String(tag('Trending', 'movie-1'))}</Text>
      <Text testID={`${id}-top10`}>{String(tag('top10', 'movie-1'))}</Text>
      <Text testID={`${id}-missing`}>{String(tag('top10', undefined))}</Text>
    </>
  );
}

const text = (id: string) => screen.getByTestId(id).props.children as string;

it('gives one title a different tag per rail and per screen', async () => {
  await render(
    <>
      <PosterBoundary>
        <Tags id="a" />
      </PosterBoundary>
      <PosterBoundary>
        <Tags id="b" />
      </PosterBoundary>
    </>,
  );
  const tags = ['a-trending', 'a-top10', 'b-trending', 'b-top10'].map(text);
  expect(new Set(tags).size).toBe(4);
  expect(tags).not.toContain('undefined');
  expect(text('a-missing')).toBe('undefined');
});

it('gives no tag outside a tab screen, so nothing moves from a modal', async () => {
  await render(<Tags id="modal" />);
  expect(text('modal-top10')).toBe('undefined');
});
