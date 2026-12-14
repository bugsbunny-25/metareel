import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AuthenticatedImage } from '@/components/AuthenticatedImage';
import { FormatLogo } from '@/components/FormatLogo';
import { Endpoint } from '@/net/endpoint';

type Shown = { uri?: string; cacheKey?: string; headers?: Record<string, string> };
const mockImages: { source: Shown; onError?: () => void }[] = [];
jest.mock('expo-image', () => ({
  Image: (props: { source: Shown; onError?: () => void }) => {
    mockImages.push(props);
    return null;
  },
}));

let mockChecking = false;
let mockSession = { status: 'signedIn', session: { token: 'mrs_test', sessionId: 1 } };
let mockVerify: (home: string) => Promise<boolean> = () => Promise.resolve(true);
const mockEndpoint = new Endpoint((home) => mockVerify(home));
jest.mock('@/auth/session', () => ({
  // A getter: the mock is hoisted above mockEndpoint's initialisation.
  get endpoint() {
    return mockEndpoint;
  },
  useSession: () => mockSession,
  useCheckingSession: () => mockChecking,
}));

const last = () => mockImages[mockImages.length - 1];
const fallback = <Text>no picture</Text>;

beforeEach(() => {
  mockImages.length = 0;
  mockChecking = false;
  mockVerify = () => Promise.resolve(true);
  mockSession = { status: 'signedIn', session: { token: 'mrs_test', sessionId: 1 } };
  mockEndpoint.configure(null, null);
});

describe('AuthenticatedImage', () => {
  it('renders the fallback, not a "null/…" URL, when signed out', async () => {
    await render(<AuthenticatedImage url="/api/v1/me/discs/images/abc.jpg" fallback={fallback} />);
    expect(screen.getByText('no picture')).toBeOnTheScreen();
    expect(mockImages).toHaveLength(0);
  });

  it('holds image loads while the session check is pending', async () => {
    mockChecking = true;
    mockEndpoint.configure('https://reel.example', null);
    await render(<AuthenticatedImage url="/x.jpg" fallback={fallback} />);
    expect(mockImages).toHaveLength(0);
  });

  it('sends the token and caches by the server and path', async () => {
    mockEndpoint.configure('https://reel.example', null);
    await render(<AuthenticatedImage url="/api/v1/me/discs/images/abc.jpg" fallback={fallback} />);
    expect(last().source).toEqual({
      uri: 'https://reel.example/api/v1/me/discs/images/abc.jpg',
      cacheKey: 'https://reel.example/api/v1/me/discs/images/abc.jpg',
      headers: { Authorization: 'Bearer mrs_test' },
    });
  });

  it('follows the endpoint to the home URL, keeping the public cache key', async () => {
    mockEndpoint.configure('https://reel.example', 'http://192.168.1.5:8080');
    await render(<AuthenticatedImage url="/x.jpg" />);
    await act(() => mockEndpoint.refresh());
    expect(last().source.uri).toBe('http://192.168.1.5:8080/x.jpg');
    expect(last().source.cacheKey).toBe('https://reel.example/x.jpg');
  });

  it('hides a failed image until the endpoint changes, then tries again', async () => {
    mockEndpoint.configure('https://reel.example', 'http://192.168.1.5:8080');
    await render(<AuthenticatedImage url="/x.jpg" fallback={fallback} />);
    await act(() => mockEndpoint.refresh());
    expect(last().source.uri).toBe('http://192.168.1.5:8080/x.jpg');

    await act(async () => last().onError!());
    expect(screen.getByText('no picture')).toBeOnTheScreen();

    // The home URL stops answering: the next probe moves to the public URL.
    mockVerify = () => Promise.resolve(false);
    await act(() => mockEndpoint.refresh());
    expect(screen.queryByText('no picture')).not.toBeOnTheScreen();
    expect(last().source.uri).toBe('https://reel.example/x.jpg');
  });
});

describe('AuthenticatedImage retries', () => {
  it('tries again on the next check even with no home URL', async () => {
    mockEndpoint.configure('https://reel.example', null);
    await render(<AuthenticatedImage url="/x.jpg" fallback={fallback} />);
    await act(async () => last().onError!());
    expect(screen.getByText('no picture')).toBeOnTheScreen();
    await act(() => mockEndpoint.refresh()); // foreground or network change
    expect(screen.queryByText('no picture')).not.toBeOnTheScreen();
    expect(last().source.uri).toBe('https://reel.example/x.jpg');
  });

  it('tries again after signing in again', async () => {
    mockEndpoint.configure('https://reel.example', null);
    const view = await render(<AuthenticatedImage url="/x.jpg" fallback={fallback} />);
    await act(async () => last().onError!());
    expect(screen.getByText('no picture')).toBeOnTheScreen();
    mockSession = { status: 'signedIn', session: { token: 'mrs_new', sessionId: 2 } };
    await view.rerender(<AuthenticatedImage url="/x.jpg" fallback={fallback} />);
    expect(screen.queryByText('no picture')).not.toBeOnTheScreen();
    expect(last().source.headers).toEqual({ Authorization: 'Bearer mrs_new' });
  });

  it('keeps two servers apart in the disk cache', async () => {
    mockEndpoint.configure('https://a.example', null);
    const view = await render(<AuthenticatedImage url="/x.jpg" />);
    const a = last().source.cacheKey;
    await act(async () => mockEndpoint.configure('https://b.example', null));
    await view.rerender(<AuthenticatedImage url="/x.jpg" />);
    expect(last().source.cacheKey).not.toBe(a);
  });
});

describe('FormatLogo', () => {
  it('draws nothing when signed out', async () => {
    await render(<FormatLogo url="/api/v1/formats/imax/logo" />);
    expect(mockImages).toHaveLength(0);
  });

  it('draws nothing after its image fails', async () => {
    mockEndpoint.configure('https://reel.example', null);
    await render(<FormatLogo url="/api/v1/formats/imax/logo" />);
    expect(last().source.uri).toBe('https://reel.example/api/v1/formats/imax/logo');
    const count = mockImages.length;
    await act(async () => last().onError!());
    expect(mockImages).toHaveLength(count);
  });
});
