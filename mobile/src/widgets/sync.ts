import { Directory, File } from 'expo-file-system';
import { addUserInteractionListener, widgetsDirectory } from 'expo-widgets';
import { Platform } from 'react-native';
import { readWidgetProps } from 'widget-props';

import { unwrap } from '@/api/client';
import { api, currentSession, subscribeSession } from '@/auth/session';
import { readHides } from '@/data/use-hides';
import { tmdbImage } from '@/lib/format';

import BreakEvenWidget from './BreakEvenWidget';
import { breakEvenProps, type Glance, newTicks, SIGNED_OUT_BREAK_EVEN, SIGNED_OUT_UP_NEXT, type UpNextProps, upNextProps, type UpNextRow } from './props';
import UpNextWidget from './UpNextWidget';

// The widgets show what GET /me/glance says. The app refreshes them on
// launch, on foreground, after the outbox sends something (a log or a tick
// changes Up next) and from the background task. Failures keep what the
// widgets show.

//
// Up next can be ticked. A press never reaches a closed app: it only changes
// what the widget holds, where the row shows as waiting. The app queues those
// ticks whenever it runs, and always before it draws the widget again, or
// that would lose them.

type Tick = ReturnType<typeof newTicks>[number];
type Queue = { add: (t: Tick) => void; waiting: (r: UpNextRow) => boolean };
let queue: Queue | null = null;

/** The outbox, connected by offline/index (which imports this file). */
export function connectWidgetTicks(q: Queue) {
  queue = q;
}

async function shownUpNext(): Promise<UpNextProps | null> {
  try {
    return Platform.OS === 'ios' ? ((await UpNextWidget.getTimeline()).at(-1)?.props ?? null) : (readWidgetProps('UpNext') as UpNextProps | null);
  } catch {
    return null;
  }
}

/** Queues what was ticked in the widget since the app last looked. */
export async function takeWidgetTicks() {
  const shown = await shownUpNext();
  const ticks = newTicks(shown);
  if (!shown || !queue || !ticks.length) return;
  // Queued first: if the app ends here, the next look finds them again, and the same tick isn't queued twice.
  ticks.forEach(queue.add);
  UpNextWidget.updateSnapshot({ ...shown, items: shown.items.map((r) => (r.tickedAt ? { ...r, queued: true } : r)) });
}

/** Copies the posters to where the widget can read them. A missing one leaves its space empty. */
async function withPosters(p: UpNextProps, g: Glance): Promise<UpNextProps> {
  if (!widgetsDirectory) return p;
  const dir = new Directory(widgetsDirectory);
  const items = await Promise.all(
    p.items.map(async (r, i) => {
      const path = g.up_next?.[i]?.poster_path;
      if (!path) return r;
      try {
        const file = new File(dir, `poster${path.replace(/\W/g, '_')}.jpg`);
        if (!file.exists) await File.downloadFileAsync(tmdbImage(path, 'w154')!, file);
        return { ...r, poster: file.uri };
      } catch {
        return r;
      }
    }),
  );
  try {
    const used = new Set(items.map((r) => r.poster));
    for (const f of dir.list()) if (f instanceof File && f.name.startsWith('poster') && !used.has(f.uri)) f.delete();
  } catch {
    // Old posters stay until next time.
  }
  return { ...p, items };
}

let last = 0;
let running: Promise<void> | null = null;
const MIN_INTERVAL = 60 * 1000;

export function refreshWidgets(opts: { force?: boolean } = {}): Promise<void> {
  if (running) return running;
  if (!opts.force && Date.now() - last < MIN_INTERVAL) return takeWidgetTicks();
  running = (async () => {
    try {
      const session = currentSession();
      if (!session) return;
      await takeWidgetTicks();
      const g = unwrap(await api.GET('/api/v1/me/glance'));
      const p = await withPosters(upNextProps(g, await readHides()), g);
      // Ticked while this was loading.
      await takeWidgetTicks();
      if (currentSession()?.sessionId !== session.sessionId || currentSession()?.server !== session.server) return;
      UpNextWidget.updateSnapshot({ ...p, items: p.items.map((r) => (queue?.waiting(r) ? { ...r, tickedAt: new Date().toISOString(), queued: true } : r)) });
      BreakEvenWidget.updateSnapshot(breakEvenProps(g));
      last = Date.now();
    } catch {
      // Offline or signed out mid-way: try again next time.
    } finally {
      running = null;
    }
  })();
  return running;
}

// The app is running, on screen or not (Android only: on iOS a press runs in the widget's own process).
try {
  addUserInteractionListener((e) => {
    if (e.source === 'UpNext') void takeWidgetTicks();
  });
} catch {
  // Widgets unavailable in this build.
}

// Signing out blanks the widgets (they would otherwise keep showing the
// account's shows and plan). Its ticks are queued first: the queue waits for
// the same user to come back.
subscribeSession(() => {
  if (currentSession()) return;
  void takeWidgetTicks().then(() => {
    if (currentSession()) return;
    try {
      UpNextWidget.updateSnapshot(SIGNED_OUT_UP_NEXT);
      BreakEvenWidget.updateSnapshot(SIGNED_OUT_BREAK_EVEN);
    } catch {
      // Widgets unavailable in this build.
    }
  });
});
