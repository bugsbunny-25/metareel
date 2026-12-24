import * as AppIntents from 'expo-app-intents';

import type { Action } from './native';
import type { Snapshot } from './words';

// iOS: Siri reads the names and the two answers from expo-app-intents' catalogs (app-intents/Entities.swift).

export async function publishSnapshot(s: Snapshot | null) {
  if (!AppIntents.isAvailable()) return;
  const stamp = s ? { owner: s.owner, at: String(s.at) } : undefined;
  await AppIntents.setEntityCatalogAsync('answer', s ? [{ id: 'next', title: s.next, metadata: stamp }, { id: 'pick', title: s.pick, metadata: stamp }] : []);
  await AppIntents.setEntityCatalogAsync('show', (s?.shows ?? []).map(({ season, episode, ...e }) => ({ ...e, metadata: { season: String(season), episode: String(episode) } })));
  await AppIntents.setEntityCatalogAsync('film', s?.films ?? []);
  await AppIntents.setEntityCatalogAsync('list', s?.lists ?? []);
}
export const pendingActions = async (): Promise<Action[]> => (AppIntents.isAvailable() ? AppIntents.getPendingInvocationsAsync() : []);
export const removeAction = (id: string) => AppIntents.removePendingInvocationAsync(id);
export const onNewAction = (listener: () => void) => (AppIntents.isAvailable() ? AppIntents.addAppIntentListener(listener) : undefined);
