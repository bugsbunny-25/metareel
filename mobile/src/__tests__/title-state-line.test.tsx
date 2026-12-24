import { render, screen } from '@testing-library/react-native';

import { TitleStateLine } from '@/components/TitleStateLine';
import { titleState } from '@/data/title-state';

jest.mock('@/offline', () => ({ ...jest.requireActual<object>('@/offline/writes') }));

it('is one line at normal text sizes and wraps when enlarged, so nothing is cut', async () => {
  const dims = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'useWindowDimensions');
  const state = titleState('movie', '1', { status: 'watchlist' }, []);
  const lines = () => screen.getByText('On your watchlist').props.numberOfLines;
  dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  await render(<TitleStateLine state={state} />);
  expect(lines()).toBe(1);
  dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3 });
  await screen.rerender(<TitleStateLine state={state} />);
  expect(lines()).toBeUndefined();
  dims.mockRestore();
});
