import { useIsFocused } from 'expo-router';
import { createContext, type PropsWithChildren, useContext, useId } from 'react';
import { SharedTransitionBoundary } from 'react-native-reanimated';

const PosterScope = createContext('');

/**
 * Wraps one screen of a tab's stack, so a poster can move between it and the
 * next one. Reanimated pairs the posters of the boundary that was active with
 * those of the one that becomes active.
 */
export function PosterBoundary({ children }: PropsWithChildren) {
  const scope = useId();
  return (
    <PosterScope value={scope}>
      <SharedTransitionBoundary isActive={useIsFocused()}>{children}</SharedTransitionBoundary>
    </PosterScope>
  );
}

/**
 * Makes the tag that ties a poster to the title page it opens: give it to the
 * poster and to openTitle / titleHref, which hands it to the page. A tag may
 * appear once on a screen, and the same title can be in several of its rails,
 * so `place` names the rail. Undefined outside a PosterBoundary (modals).
 */
export function usePosterTag() {
  const scope = useContext(PosterScope);
  return (place: string, key: string | number | null | undefined) => (scope && key ? `${scope}/${place}/${key}` : undefined);
}
