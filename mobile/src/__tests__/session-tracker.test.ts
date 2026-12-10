import { SessionTracker } from '@/offline/session-tracker';

test('a valid launch restore keeps the backoff', () => {
  expect(new SessionTracker().signedIn('https://a#1')).toBe(false);
});

test('signing in after a cold launch whose saved session had expired forces the flush', () => {
  const t = new SessionTracker();
  t.signedOut(); // the launch found the saved session expired
  expect(t.signedIn('https://a#1')).toBe(true);
});

test('a sign-out and back in, or another account, is a new session', () => {
  const t = new SessionTracker();
  expect(t.signedIn('https://a#1')).toBe(false);
  expect(t.signedIn('https://a#1')).toBe(false); // a home URL change
  t.signedOut();
  expect(t.signedIn('https://a#1')).toBe(true);
  expect(t.signedIn('https://a#2')).toBe(true);
});
