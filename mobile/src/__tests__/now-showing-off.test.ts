import { nowShowing, startNowShowing, stopNowShowing } from '@/nowshowing';

let mockOn = false;
jest.mock('expo-widgets', () => ({ areActivitiesEnabled: () => mockOn }));
jest.mock('expo-notifications', () => ({ AndroidImportance: {} }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => undefined, removeItemSync: () => undefined } }));

test.each([
  [false, 'off'],
  [true, 'shown'],
])('with Live Activities %s, starting says "%s" and the film is kept as playing', async (on, said) => {
  mockOn = on;
  expect(await startNowShowing({ kind: 'movie', id: '1', title: 'Heat', poster: '', venue: '', runtime: 170 })).toBe(said);
  expect(nowShowing()?.title).toBe('Heat');
  await stopNowShowing();
});
