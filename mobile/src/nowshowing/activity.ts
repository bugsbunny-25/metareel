import type { LiveActivity, LiveActivityFactory } from 'expo-widgets';

import type { NowShowingProps } from './props';

type Activity = Pick<LiveActivity<NowShowingProps>, 'getState' | 'update' | 'end'>;
type Factory = Pick<LiveActivityFactory<NowShowingProps>, 'start'> & { getInstances(): Activity[] };

/** Still on screen and updatable. getState throws once the system has dropped the activity. */
function isLive(activity: Activity): boolean {
  try {
    return ['pending', 'active', 'stale'].includes(activity.getState());
  } catch {
    return false;
  }
}

/**
 * Updates the running Live Activity, or starts one. iOS also lists ended
 * activities while their card is on the lock screen: they can't be updated,
 * so they are cleared.
 */
export async function showActivity(factory: Factory, props: NowShowingProps, staleDate: Date) {
  const all = factory.getInstances();
  const live = all.filter(isLive);
  await Promise.allSettled(all.filter((a) => !live.includes(a)).map((a) => a.end('immediate')));
  if (live.length) await Promise.all(live.map((a) => a.update(props, { staleDate })));
  else factory.start(props, { url: props.logUrl, staleDate });
}
