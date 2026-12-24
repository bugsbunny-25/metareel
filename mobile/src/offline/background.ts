import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { SessionEndedError } from '@/api/client';
import { takeActions } from '@/assistant/intents';
import { refreshAssistant } from '@/assistant/sync';
import { currentSession, ensureSession } from '@/auth/session';
import { syncEpisodeReminders } from '@/notifications/reminders';
import { refreshWidgets, takeWidgetTicks } from '@/widgets/sync';

import { flushOutbox, outbox } from './index';

// Sends queued writes and refreshes the episode reminders and the widgets
// when the OS gives the app background time (every 30 minutes at best; the
// OS decides). Defined at module scope, imported from
// the entry file, so it exists when the app is started headless.
const TASK = 'metareel-outbox';

TaskManager.defineTask(TASK, async () => {
  try {
    if (!(await ensureSession({ background: true })) || !currentSession()) return BackgroundTask.BackgroundTaskResult.Success;
    await takeWidgetTicks();
    await takeActions();
    await flushOutbox();
    await syncEpisodeReminders();
    await refreshWidgets({ force: true });
    await refreshAssistant({ force: true });
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (err) {
    if (err instanceof SessionEndedError) return BackgroundTask.BackgroundTaskResult.Success;
    return BackgroundTask.BackgroundTaskResult.Failed;
  } finally {
    // No retry timer outlives the task: the app flushes again on launch,
    // foreground and reconnect, and the next task run does too.
    outbox.cancelWake();
  }
});

export async function registerBackgroundSync() {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(TASK))) {
      await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 30 });
    }
  } catch {
    // Background work unavailable (e.g. restricted by the OS): the app still
    // flushes on launch, on foreground and when the network comes back.
  }
}
