import { act, render, screen, userEvent } from '@testing-library/react-native';

import { CurrencyPicker, DefaultCharts, MyServices, parseStaleDays, ScreenUnitPicker, StaleDays } from '@/components/PreferenceFields';

const mockUpdate = jest.fn();
const mockSetScope = jest.fn();
const mockInvalidate = jest.fn();
let mockOwnScope = false;
type Prefs = { country?: string; provider?: string; currency?: string; services?: number[]; screen_unit?: 'm' | 'ft'; stale_days?: number };
let mockPrefs: Prefs | undefined;
let mockRotation: { provider_id: number; provider_name: string; logo_path?: string }[] = [];
let mockFetchStatus: 'idle' | 'fetching' | 'paused' = 'idle';
let mockRotationPaused = false;
const mockRefetch = jest.fn();

jest.mock('@/data/preferences', () => ({ updatePreferences: (p: object) => mockUpdate(p) }));
jest.mock('@/query/client', () => ({ queryClient: { invalidateQueries: (k: object) => mockInvalidate(k) } }));
jest.mock('@/auth/session', () => ({ api: {}, currentAccount: () => null, currentSession: () => null, subscribeSession: () => () => undefined }));
jest.mock('@/widgets/sync', () => ({ refreshWidgets: jest.fn() }));
jest.mock('@/assistant/sync', () => ({ refreshAssistant: jest.fn() }));
jest.mock('@/components/ServiceLogo', () => ({ ServiceLogo: () => null }));
jest.mock('@/data/queries', () => ({
  usePreferences: () => ({ data: mockPrefs, isError: false, isFetching: false, fetchStatus: mockFetchStatus, refetch: mockRefetch }),
  useRotation: () =>
    mockRotationPaused
      ? { data: undefined, isPending: true, isError: false, isFetching: false, fetchStatus: 'paused', refetch: jest.fn() }
      : { data: { services: mockRotation }, isPending: false, isError: false, isFetching: false, fetchStatus: 'idle', refetch: jest.fn() },
}));
jest.mock('@/data/scope', () => ({
  ...jest.requireActual<typeof import('@/data/scope')>('@/data/scope'),
  hasOwnScope: () => mockOwnScope,
  setScope: (s: object) => mockSetScope(s),
  useChartReference: () => ({
    data: {
      countries: [
        { code: 'US', name: 'United States' },
        { code: 'IN', name: 'India' },
      ],
      providers: [
        { slug: 'netflix', countries: ['US', 'IN'] },
        { slug: 'hulu', countries: ['US'] },
        { slug: 'hotstar', countries: ['IN'] },
      ],
    },
    isError: false,
    isFetching: false,
    fetchStatus: 'idle',
    refetch: jest.fn(),
  }),
}));
jest.mock('expo-sqlite/kv-store', () => ({ getItemSync: () => null, setItemSync: () => {} }));

beforeEach(() => {
  jest.useFakeTimers();
  mockUpdate.mockReset().mockResolvedValue({});
  mockSetScope.mockClear();
  mockInvalidate.mockClear();
  mockOwnScope = false;
  mockFetchStatus = 'idle';
  mockRotationPaused = false;
  mockRefetch.mockClear();
});
afterEach(() => jest.useRealTimers());

async function press(name: string) {
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name }));
  await act(() => jest.runAllTimersAsync());
}

describe('DefaultCharts', () => {
  it('saves a new country, keeping the service when it charts there', async () => {
    mockPrefs = { country: 'US', provider: 'netflix' };
    await render(<DefaultCharts />);
    await press('India');
    expect(mockUpdate).toHaveBeenCalledWith({ country: 'IN', provider: 'netflix' });
    // This phone follows the preference already, so its own scope isn't written.
    expect(mockSetScope).not.toHaveBeenCalled();
  });

  it("takes the country's first service otherwise, and switches a phone that picked its own", async () => {
    mockPrefs = { country: 'US', provider: 'hulu' };
    mockOwnScope = true;
    await render(<DefaultCharts />);
    await press('India');
    expect(mockUpdate).toHaveBeenCalledWith({ country: 'IN', provider: 'netflix' });
    expect(mockSetScope).toHaveBeenCalledWith({ country: 'IN', provider: 'netflix' });
  });

  it('shows only the services charting in the country', async () => {
    mockPrefs = { country: 'IN', provider: 'netflix' };
    await render(<DefaultCharts />);
    expect(screen.getByRole('button', { name: 'Hotstar' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Hulu' })).not.toBeOnTheScreen();
  });

  it('moves the choice at once, then back with the reason when the save fails', async () => {
    mockPrefs = { country: 'US', provider: 'netflix' };
    let refuse = (_: Error) => {};
    mockUpdate.mockReturnValue(new Promise((_, r) => (refuse = r)));
    await render(<DefaultCharts />);
    await press('India');
    expect(screen.getByRole('button', { name: 'India', disabled: true })).toBeSelected();
    expect(screen.getByRole('button', { name: 'United States', disabled: true })).not.toBeSelected();
    await act(async () => refuse(new Error('offline')));
    expect(screen.getByRole('button', { name: 'India' })).not.toBeSelected();
    expect(screen.getByRole('button', { name: 'United States' })).toBeSelected();
    expect(screen.getByText("! Couldn't save: offline")).toBeOnTheScreen();
  });
});

describe('MyServices', () => {
  beforeEach(() => {
    mockRotation = [
      { provider_id: 8, provider_name: 'Netflix' },
      { provider_id: 337, provider_name: 'Disney Plus' },
    ];
  });

  it('adds and removes a service, then refreshes the watchlist insights', async () => {
    mockPrefs = { country: 'US', services: [8] };
    await render(<MyServices />);
    expect(screen.getByRole('button', { name: 'Netflix' })).toBeSelected();
    await press('Disney Plus');
    expect(mockUpdate).toHaveBeenLastCalledWith({ services: [8, 337] });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['watchlist-insights'] });
    await press('Netflix');
    expect(mockUpdate).toHaveBeenLastCalledWith({ services: [] });
  });

  it('asks for a country first', async () => {
    mockPrefs = {};
    await render(<MyServices />);
    expect(screen.getByText('Pick your country above to choose the services you pay for.')).toBeOnTheScreen();
  });
});

describe('CurrencyPicker', () => {
  it('saves a currency, and Automatic clears it', async () => {
    mockPrefs = { country: 'IN' };
    await render(<CurrencyPicker />);
    expect(screen.getByRole('button', { name: 'Automatic (INR)' })).toBeSelected();
    await press('GBP');
    expect(mockUpdate).toHaveBeenLastCalledWith({ currency: 'GBP' });
  });

  it('clears a saved currency and keeps one outside the list', async () => {
    mockPrefs = { country: 'US', currency: 'NZD' };
    await render(<CurrencyPicker />);
    expect(screen.getByRole('button', { name: 'NZD' })).toBeSelected();
    await press('Automatic (USD)');
    expect(mockUpdate).toHaveBeenLastCalledWith({ currency: null });
  });
});

describe('ScreenUnitPicker', () => {
  it("disables the choices while one is saving, so a second tap can't race it", async () => {
    mockPrefs = {};
    let finish = (_: object) => {};
    mockUpdate.mockReturnValue(new Promise((r) => (finish = r)));
    await render(<ScreenUnitPicker />);
    const user = userEvent.setup();
    await user.press(screen.getByRole('button', { name: 'Feet' }));
    expect(screen.getByRole('button', { name: 'Metres' })).toBeDisabled();
    await act(async () => {
      finish({});
      await jest.runAllTimersAsync();
    });
    expect(screen.getByRole('button', { name: 'Metres' })).toBeEnabled();
  });

  it('defaults to metres and saves feet', async () => {
    mockPrefs = {};
    await render(<ScreenUnitPicker />);
    expect(screen.getByRole('button', { name: 'Metres' })).toBeSelected();
    await press('Feet');
    expect(mockUpdate).toHaveBeenLastCalledWith({ screen_unit: 'ft' });
  });
});

describe('StaleDays', () => {
  it('shows the saved days (30 when unset) and saves a new value, then refreshes the shows', async () => {
    mockPrefs = {};
    await render(<StaleDays />);
    const input = screen.getByLabelText("Haven't watched in a while, in days");
    expect(input).toHaveDisplayValue('30');
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, '45');
    await press('Save');
    expect(mockUpdate).toHaveBeenLastCalledWith({ stale_days: 45 });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['shows'] });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['stats', 'detailed'] }); // its show stages use the days too
  });

  it('refuses days outside 7 to 365 without saving', async () => {
    mockPrefs = { stale_days: 60 };
    await render(<StaleDays />);
    const input = screen.getByLabelText("Haven't watched in a while, in days");
    expect(input).toHaveDisplayValue('60');
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, '3');
    await press('Save');
    expect(screen.getByText('Pick between 7 and 365 days.')).toBeOnTheScreen();
    expect(mockUpdate).not.toHaveBeenCalled();
    // Editing again clears the complaint until the next save.
    await user.type(input, '0');
    expect(screen.queryByText('Pick between 7 and 365 days.')).not.toBeOnTheScreen();
  });

  it('parses whole days in range only', () => {
    expect(parseStaleDays(' 7 ')).toBe(7);
    expect(parseStaleDays('365')).toBe(365);
    for (const bad of ['', '6', '366', '1.5', '-10', 'abc']) expect(parseStaleDays(bad)).toBeNull();
  });
});

// Offline with nothing cached, the preferences query pauses rather than
// failing: that needs the same Retry as an error, not a spinner forever.
describe('paused offline', () => {
  it('DefaultCharts offers a retry, and the other fields no spinner', async () => {
    mockPrefs = undefined;
    mockFetchStatus = 'paused';
    await render(
      <>
        <DefaultCharts />
        <CurrencyPicker />
        <StaleDays />
      </>,
    );
    expect(screen.getByText("Couldn't load your preferences.")).toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await press('Try again');
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('MyServices offers a retry when the services list is paused', async () => {
    mockPrefs = { country: 'US', services: [] };
    mockRotationPaused = true;
    await render(<MyServices />);
    expect(screen.getByText("Couldn't load the services.")).toBeOnTheScreen();
  });
});
