import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { Alert, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabbedRoot } from '@/layout/TabbedRoot';
import { EpisodeView } from '@/screens/EpisodeView';
import { ShowView } from '@/screens/ShowView';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...a: unknown[]) => mockPush(...a) },
  useIsFocused: () => true,
  Stack: { Screen: () => null },
}));
jest.mock('@/auth/session', () => ({ api: {}, currentSession: () => null, endpoint: () => '' }));
jest.mock('@/query/client', () => ({ queryClient: { invalidateQueries: jest.fn() } }));
jest.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: jest.fn() }) }));

const mockMark = jest.fn();
jest.mock('@/lib/actions', () => ({
  markEpisode: (...a: unknown[]) => mockMark(...a),
  openEpisode: jest.fn(),
  openLog: jest.fn(),
  openTitle: jest.fn(),
  setWatchlist: jest.fn(),
}));
jest.mock('@/offline', () => ({ ...jest.requireActual<object>('@/offline/writes'), useOutbox: () => [], watchlistShown: () => false, episodeQueued: () => false, useEpisodeQueued: () => false }));
jest.mock('@/data/top10now', () => ({ useTop10Of: () => null }));

let mockEpisode: unknown;
let mockShow: unknown;
jest.mock('@/data/queries', () => ({
  useEpisode: () => ({ data: mockEpisode }),
  useShow: () => ({ data: mockShow, isPending: false }),
  usePreferences: () => ({ data: { hide_episode_names: false } }),
  useTitleOverview: () => ({ data: undefined }),
  useMyTitle: () => ({ data: undefined }),
}));
// ShowView's heavier sections aren't under test here.
jest.mock('@/screens/title-parts', () => ({ About: () => null, Charting: () => null, Hero: () => null, Scores: () => null, WhereToWatch: () => null }));
jest.mock('@/screens/cast-parts', () => ({ CastAndCrew: () => null }));
jest.mock('@/components/Top10Graph', () => ({ Top10Graph: () => null }));

beforeEach(() => {
  jest.useFakeTimers();
  mockPush.mockClear();
  mockMark.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const aired = '2020-01-01';
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const wrapper = ({ children }: { children: React.ReactNode }) => <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>;

function episode(watches: { id: number }[]) {
  return {
    live: true,
    show: { tmdb_id: 1, title: 'Severance' },
    episode: { season_number: 1, episode_number: 2, name: 'Half Loop', air_date: aired },
    watches: watches.map((w) => ({ ...w, watched_at: '2024-01-01T20:00:00Z' })),
  };
}

describe('EpisodeView "Watched N×"', () => {
  it('opens the latest watch instead of doing nothing', async () => {
    mockEpisode = episode([{ id: 9 }, { id: 4 }]); // newest first
    const user = userEvent.setup();
    await render(<EpisodeView show="1" season={1} episode={2} />, { wrapper });

    const watched = screen.getByRole('button', { name: 'Watched 2 times' });
    expect(watched).toHaveProp('accessibilityHint', 'Opens your latest watch');
    await user.press(watched);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/watch/[id]', params: { id: '9' } });
    expect(mockMark).not.toHaveBeenCalled();
  });

  it('marks an unwatched episode', async () => {
    mockEpisode = episode([]);
    const user = userEvent.setup();
    await render(<EpisodeView show="1" season={1} episode={2} />, { wrapper });

    await user.press(screen.getByRole('button', { name: 'Mark watched' }));
    expect(mockMark).toHaveBeenCalledWith('1', 'Severance', 1, 2);
  });
});

describe('ShowView "mark up to here"', () => {
  it('is an accessibility action as well as a long-press', async () => {
    mockShow = {
      title: { title: 'Severance' },
      seasons: [
        {
          season_number: 1,
          episodes: [
            { season_number: 1, episode_number: 1, name: 'Good News About Hell', air_date: aired },
            { season_number: 1, episode_number: 2, name: 'Half Loop', air_date: aired },
          ],
        },
      ],
    };
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const user = userEvent.setup();
    await render(<ShowView id="1" />, { wrapper });

    const row = screen.getByRole('button', { name: /Half Loop/ });
    expect(row).toHaveProp('accessibilityActions', [{ name: 'markUpTo', label: 'Mark watched up to here' }]);
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'markUpTo' } });
    expect(alert).toHaveBeenCalledTimes(1);
    const buttons = alert.mock.calls[0][2]!;
    buttons.find((b) => b.text === 'Mark')!.onPress!();
    expect(mockMark).toHaveBeenCalledWith('1', 'Severance', 1, 2, 'up_to');

    // The long-press still does the same.
    await user.longPress(screen.getByRole('button', { name: /Good News/ }));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(alert.mock.calls[1][0]).toBe('Mark up to S01 E01?');
  });
});

describe('TabbedRoot', () => {
  it('pads the side insets once, for the tabs and the page alike', async () => {
    let seen: { left: number; right: number } | undefined;
    function Page() {
      const i = useSafeAreaInsets();
      seen = { left: i.left, right: i.right };
      return <Text>page</Text>;
    }
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 844, height: 390 }, insets: { top: 0, bottom: 21, left: 59, right: 59 } }}>
        <TabbedRoot title="You" actions={[]} segments={[{ key: 'a', label: 'A' }]} segment="a" onSegment={() => {}}>
          <View>
            <Page />
          </View>
        </TabbedRoot>
      </SafeAreaProvider>,
    );
    // Under the provider: TabbedRoot's own container.
    const root = screen.toJSON() as unknown as { children: { props: { style: object } }[] };
    expect(root.children[0].props.style).toMatchObject({ paddingLeft: 59, paddingRight: 59 });
    // A ListDetail in the page (Diary) must not pad them again.
    expect(seen).toEqual({ left: 0, right: 0 });
  });
});
