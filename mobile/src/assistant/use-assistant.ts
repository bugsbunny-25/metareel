import { useEffect } from 'react';
import { AppState } from 'react-native';

import { takeActions } from './intents';
import { onNewAction } from './native';
import { refreshAssistant } from './sync';

/** Keeps Siri, Shortcuts and Android's app functions in step while signed in, and does what they were asked. */
export function useAssistant(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    const look = () => void takeActions().then(() => refreshAssistant());
    look();
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') look();
    });
    const asked = onNewAction(() => void takeActions());
    return () => {
      app.remove();
      asked?.remove();
    };
  }, [signedIn]);
}
