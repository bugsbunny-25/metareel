import { Image } from 'expo-image';
import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { tmdbImage } from '@/lib/format';
import { posterTransition } from '@/lib/motion';

const SharedImage = Animated.createAnimatedComponent(Image);

/**
 * A poster's artwork, filling its box. With `sharedTag` (usePosterTag) it
 * moves between a list and the title page. The image itself is shared, not
 * the box: a moving view's children keep their size, so only an image that is
 * the shared view scales with it. It then has to carry its own corners.
 */
export function PosterImage({ path, width, radius, sharedTag }: { path: string; width: number; radius: number; sharedTag?: string }) {
  const large = width > 120;
  return (
    <SharedImage
      sharedTransitionTag={sharedTag}
      sharedTransitionStyle={posterTransition}
      source={{ uri: tmdbImage(path, large ? 'w342' : 'w185')! }}
      // The list's smaller copy is cached: it stands in until the large one loads.
      placeholder={large && sharedTag ? { uri: tmdbImage(path, 'w185')! } : undefined}
      placeholderContentFit="cover"
      style={[StyleSheet.absoluteFill, { borderRadius: radius, borderCurve: 'continuous' }]}
      contentFit="cover"
      // With downscaling, Android loads the image again at each size of the
      // move, and the poster goes blank on the way back.
      allowDownscaling={!sharedTag}
      transition={150}
      accessible={false}
    />
  );
}
