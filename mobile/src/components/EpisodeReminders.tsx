import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { localDay } from '@/data/collections';
import { shortDay } from '@/lib/format';
import { setEpisodeReminders, useEpisodeReminders, useReminderStatus } from '@/notifications/reminders';

import { Button } from './Button';
import { Text } from './Text';
import { Toggle } from './Toggle';

/** The switch for reminders of new episodes. In setup it is a plain question, without what is scheduled. */
export function EpisodeReminders({ setup }: { setup?: boolean }) {
  const on = useEpisodeReminders();
  const scheduled = useReminderStatus();
  // Where you put the switch, until it is known to have worked: it moves at once, and back if not.
  const [want, setWant] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  return (
    <>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text>{setup ? 'Tell me about new episodes' : 'New episodes'}</Text>
          <Text variant="muted">{setup ? 'At 6 pm on the day they air' : 'At 6 pm on the day a new episode of a show you follow airs. Scheduled on this phone.'}</Text>
        </View>
        <Toggle
          value={want ?? on}
          disabled={want !== null}
          label="New episode reminders"
          onValueChange={async (v) => {
            setWant(v);
            setBlocked((await setEpisodeReminders(v)) === 'blocked');
            setWant(null);
          }}
        />
      </View>
      {on && !setup ? (
        <Text variant="muted">
          {scheduled.next
            ? `Next: ${scheduled.next.title}, ${shortDay(localDay(scheduled.next.at))}${scheduled.count > 1 ? ` · ${scheduled.count} scheduled` : ''}`
            : scheduled.count
              ? `${scheduled.count} scheduled`
              : 'Nothing airing in the next two weeks.'}
        </Text>
      ) : null}
      {blocked ? (
        <>
          <Text variant="muted">Notifications are off for metareel. Allow them in the system settings, then turn this on.</Text>
          <Button kind="quiet" title="Open settings" onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', gap: 12, alignItems: 'center' } });
