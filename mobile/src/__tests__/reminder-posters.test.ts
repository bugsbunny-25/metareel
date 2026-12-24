import * as Notifications from 'expo-notifications';

import { api, currentSession } from '@/auth/session';
import { keepReminderPosters, reminderPoster } from '@/notifications/posters';
import { setEpisodeReminders, syncEpisodeReminders } from '@/notifications/reminders';

jest.mock('expo-notifications', () => ({
  AndroidImportance: {},
  SchedulableTriggerInputTypes: { DATE: 'date' },
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => ''),
}));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => undefined } }));
jest.mock('@/auth/session', () => ({ api: { GET: jest.fn() }, currentSession: jest.fn(), subscribeSession: jest.fn() }));
jest.mock('@/api/client', () => ({ unwrap: (r: unknown) => r }));
jest.mock('@/data/use-hides', () => ({ readHides: async () => ({ details: true, names: false }) }));
jest.mock('@/notifications/posters', () => ({ reminderPoster: jest.fn(), keepReminderPosters: jest.fn() }));

const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
const scheduled = Notifications.getAllScheduledNotificationsAsync as jest.Mock;
const poster = reminderPoster as jest.Mock;
const session = currentSession as jest.Mock;
const tomorrow = new Date(Date.now() + 24 * 3600_000);
const day = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, '0'), String(tomorrow.getDate()).padStart(2, '0')].join('-');
const sync = () => syncEpisodeReminders({ force: true });

beforeEach(async () => {
  session.mockReturnValue({ sessionId: 1, server: 'https://a.example' });
  (api.GET as jest.Mock).mockResolvedValue({ episodes: [{ tmdb_id: '100', show_title: 'Slow Horses', poster_path: '/p.jpg', air_date: day, season_number: 5, episode_number: 3 }] });
  poster.mockResolvedValue('file:///p.jpg');
  scheduled.mockResolvedValue([]);
  await setEpisodeReminders(true);
  jest.clearAllMocks();
});

test('a reminder shows the poster, and only the posters in use are kept', async () => {
  await sync();
  expect(schedule.mock.calls[0][0].content).toMatchObject({ title: 'Slow Horses', image: 'file:///p.jpg', data: { poster: '/p.jpg' } });
  expect(keepReminderPosters).toHaveBeenCalledWith(['/p.jpg']);
});

test('without a poster file it is scheduled as before', async () => {
  poster.mockResolvedValue(null);
  await sync();
  expect(schedule.mock.calls[0][0].content).not.toHaveProperty('image');
});

test('one that already has its poster is left alone; one without gets it', async () => {
  await sync();
  const { identifier, content } = schedule.mock.calls[0][0];
  schedule.mockClear();
  scheduled.mockResolvedValue([{ identifier, content }]);
  await sync();
  expect(schedule).not.toHaveBeenCalled();
  scheduled.mockResolvedValue([{ identifier, content: { ...content, data: { ...content.data, poster: undefined } } }]);
  await sync();
  expect(schedule).toHaveBeenCalledTimes(1);
});

test('nothing is scheduled for an account that signed out while posters loaded', async () => {
  poster.mockImplementation(async () => {
    session.mockReturnValue(null);
    return 'file:///p.jpg';
  });
  await sync();
  expect(schedule).not.toHaveBeenCalled();
});
