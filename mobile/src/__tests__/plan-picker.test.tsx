import { render, screen, userEvent } from '@testing-library/react-native';

import { blankForm } from '@/log/form';
import { PlanPicker } from '@/log/sections';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
jest.mock('@/auth/session', () => ({ api: {} }));
jest.mock('@/components/FormatLogo', () => ({ FormatLogo: () => null }));
jest.mock('@/components/ServiceLogo', () => ({ ServiceLogo: () => null }));
jest.mock('@/components/DateTimeField', () => ({ DateTimeField: () => null }));
jest.mock('@/data/nearby', () => ({ findNearby: jest.fn() }));

type Sub = { id: number; plan: string; started_on: string; ended_on?: string | null; currency?: string };
let mockSubs: Sub[] | undefined;
jest.mock('@/data/queries', () => ({
  useSubscriptions: () => ({ data: mockSubs ? { subscriptions: mockSubs } : undefined, isPending: !mockSubs }),
  useFormats: () => ({ data: undefined }),
  useServices: () => ({ data: undefined }),
}));

const form = () => ({ ...blankForm({ now: new Date('2026-12-09T18:00:00Z'), zone: 'UTC' }), place: 'theater' as const });

beforeEach(() => {
  jest.useFakeTimers();
  mockPush.mockClear();
});
afterEach(() => jest.useRealTimers());

describe('PlanPicker', () => {
  it('says where to add a plan when there is none, with nothing to tap', async () => {
    mockSubs = [];
    await render(<PlanPicker f={form()} set={jest.fn()} />);
    expect(screen.getByText(/No cinema plans yet\. Add yours .* on the web, under Settings → Cinema subscriptions/)).toBeOnTheScreen();
    expect(screen.queryByRole('link')).not.toBeOnTheScreen();
  });

  it('links to your plans when none ran that day', async () => {
    mockSubs = [{ id: 1, plan: 'A-List', started_on: '2025-01-01', ended_on: '2025-06-30' }];
    const user = userEvent.setup();
    await render(<PlanPicker f={form()} set={jest.fn()} />);
    expect(screen.getByText('None of your plans ran on this day.')).toBeOnTheScreen();
    await user.press(screen.getByRole('link'));
    expect(mockPush).toHaveBeenCalledWith('/subscriptions');
  });

  it('offers the plans that ran that day', async () => {
    mockSubs = [{ id: 2, plan: 'Unlimited', started_on: '2026-01-01', currency: 'GBP' }];
    const set = jest.fn();
    const user = userEvent.setup();
    await render(<PlanPicker f={form()} set={set} />);
    await user.press(screen.getByRole('button', { name: 'Unlimited' }));
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ subId: 2, subTouched: true }));
  });
});
