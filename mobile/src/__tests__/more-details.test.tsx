import { render, screen, userEvent } from '@testing-library/react-native';

import { Text } from '@/components/Text';
import { blankForm, type LogForm } from '@/log/form';
import { detailsSummary, MoreDetails } from '@/log/sections';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/auth/session', () => ({ api: {} }));
jest.mock('@/components/FormatLogo', () => ({ FormatLogo: () => null }));
jest.mock('@/components/ServiceLogo', () => ({ ServiceLogo: () => null }));
jest.mock('@/components/DateTimeField', () => ({ DateTimeField: () => null }));
jest.mock('@/data/nearby', () => ({ findNearby: jest.fn() }));
jest.mock('@/data/queries', () => ({
  useSubscriptions: () => ({ data: undefined, isPending: true }),
  useFormats: () => ({ data: undefined }),
  useServices: () => ({ data: undefined }),
}));

const blank = () => blankForm({ now: new Date('2026-12-09T18:00:00Z'), zone: 'UTC' });
const withDetails = (patch: Partial<LogForm>) => ({ ...blank(), ...patch });

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('MoreDetails', () => {
  it('is closed for a quick log and opens on tap', async () => {
    const user = userEvent.setup();
    await render(
      <MoreDetails f={blank()}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    const toggle = screen.getByRole('button', { name: /More details/ });
    expect(toggle).toBeCollapsed();
    expect(screen.queryByText('Where fields')).not.toBeOnTheScreen();
    await user.press(toggle);
    expect(screen.getByText('Where fields')).toBeOnTheScreen();
    expect(toggle).toBeExpanded();
  });

  it('opens by itself when the watch has details, and can be closed', async () => {
    const user = userEvent.setup();
    await render(
      <MoreDetails f={withDetails({ place: 'streaming', tags: 'rainy day' })}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    expect(screen.getByText('Where fields')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /More details/ }));
    expect(screen.queryByText('Where fields')).not.toBeOnTheScreen();
    // Closed, its row says what it holds.
    expect(screen.getByText('Streaming · 1 tag')).toBeOnTheScreen();
  });
});

describe('MoreDetails keeps its state', () => {
  it('stays open when the tags or place that opened it are cleared', async () => {
    const view = await render(
      <MoreDetails f={withDetails({ place: 'streaming', tags: 'rainy day' })}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    await view.rerender(
      <MoreDetails f={withDetails({ place: '', tags: '' })}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    expect(screen.getByText('Where fields')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /More details/ })).toBeExpanded();
  });

  it('opens when a save fails on a field inside it', async () => {
    const view = await render(
      <MoreDetails f={blank()} reveal={0}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    expect(screen.queryByText('Where fields')).not.toBeOnTheScreen();
    await view.rerender(
      <MoreDetails f={blank()} reveal={1}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    expect(screen.getByText('Where fields')).toBeOnTheScreen();
  });

  it('says what it holds once (the label), with no hint repeating it', async () => {
    await render(
      <MoreDetails f={withDetails({ tags: 'a' })}>
        <Text>Where fields</Text>
      </MoreDetails>,
    );
    expect(screen.getByRole('button', { name: /More details/ })).not.toHaveProp('accessibilityHint', expect.anything());
  });
});

describe('detailsSummary', () => {
  it('names the cinema, picture and sound, and the tag count', () => {
    expect(detailsSummary(blank())).toBe('');
    expect(
      detailsSummary(withDetails({ place: 'theater', venue: { id: 1, name: 'Prince Charles Cinema' } as LogForm['venue'], resolution: '4k', tags: 'a, b' })),
    ).toBe('Prince Charles Cinema · picture and sound · 2 tags');
  });
});
