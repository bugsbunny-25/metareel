import { Directory, File, Paths } from 'expo-file-system';

import { tmdbImage } from '@/lib/format';

// Posters shown in reminders. Android reads the file when the reminder
// appears, up to two weeks later, so they aren't kept in the cache, which
// the system may empty.
const folder = () => new Directory(Paths.document, 'reminder-posters');
// With its own extension: iOS refuses a picture whose type doesn't match.
const fileName = (path: string) => path.replace(/^\//, '').replace(/[^\w.]/g, '_');

/** The poster as a local file, downloaded if it isn't there yet; null when it can't be. */
export async function reminderPoster(path: string): Promise<string | null> {
  try {
    const dir = folder();
    if (!dir.exists) dir.create({ intermediates: true });
    const file = new File(dir, fileName(path));
    if (!file.exists) await File.downloadFileAsync(tmdbImage(path)!, file);
    return file.uri;
  } catch {
    return null;
  }
}

/** Deletes the posters no reminder uses. */
export function keepReminderPosters(paths: string[]) {
  try {
    const dir = folder();
    if (!dir.exists) return;
    const used = new Set(paths.map(fileName));
    for (const f of dir.list()) if (!used.has(f.name)) f.delete();
  } catch {
    // They stay until next time.
  }
}
