import type { ComponentProps } from 'react';

import { useTheme } from '@/theme';

import { Text } from './Text';

/** Text with its stars in orange, your own colour. */
export function StarredText({ text, variant = 'muted' }: { text: string; variant?: ComponentProps<typeof Text>['variant'] }) {
  const { colors } = useTheme();
  return text.split(/([★½]+)/).map((t, i) =>
    i % 2 ? (
      <Text key={i} variant={variant} style={{ color: colors.accentYours }}>
        {t}
      </Text>
    ) : (
      t
    ),
  );
}
