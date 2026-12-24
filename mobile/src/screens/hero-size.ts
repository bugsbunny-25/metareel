import { useWindowDimensions } from 'react-native';

import { useWindowClass } from '@/layout/window-class';

/** Heights that keep the buttons on the first screen: a short window gets less artwork. */
export function useHeroSize() {
  const { width, height } = useWindowDimensions();
  const wide = useWindowClass() !== 'compact';
  const poster = wide ? 180 : 104;
  const art = Math.round(wide ? height * 0.36 : Math.min(width * 0.62, height * 0.3));
  // The poster starts where the fade is solid enough for words beside it.
  // Room for both buttons beside the card's poster on the narrowest phones.
  return { poster, card: wide ? 180 : width < 360 ? 104 : 132, art, over: Math.round(art * 0.68) };
}
