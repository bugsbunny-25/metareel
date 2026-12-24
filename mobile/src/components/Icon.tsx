import Svg, { Path } from 'react-native-svg';

// The web app's icon set (app/src/components/Icon.svelte, 20x20 strokes),
// plus the tab icons.
const PATHS = {
  bookmark: 'M6 3.5h8v13l-4-3-4 3z',
  'bookmark-fill': 'M6 3.5h8v13l-4-3-4 3z',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  plus: 'M10 4.5v11M4.5 10h11',
  pin: 'M10 17s-5-4.6-5-8.5a5 5 0 0110 0C15 12.4 10 17 10 17z',
  heart: 'M10 16.5s-6-3.6-6-8a3.3 3.3 0 016-1.9 3.3 3.3 0 016 1.9c0 4.4-6 8-6 8z',
  'heart-fill': 'M10 16.5s-6-3.6-6-8a3.3 3.3 0 016-1.9 3.3 3.3 0 016 1.9c0 4.4-6 8-6 8z',
  back: 'M12.5 4.5L7 10l5.5 5.5',
  'check-circle': 'M10 17.5a7.5 7.5 0 100-15 7.5 7.5 0 000 15zM6.8 10.2l2.2 2.2 4.4-4.6',
  // Waiting to sync: a clock face, so pending differs from watched by more than colour.
  clock: 'M10 17.5a7.5 7.5 0 100-15 7.5 7.5 0 000 15zM10 6v4l2.6 2',
  search: 'M8.5 14a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM12.5 12.5l4 4',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  list: 'M7 5h10M7 10h10M7 15h10M3.5 5h.01M3.5 10h.01M3.5 15h.01',
  grid: 'M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z',
  close: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  filter: 'M3.5 6h13M6 10h8M8.5 14h3',
  drag: 'M4 8h12M4 12h12',
  eye: 'M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.800 5-7.500 5-7.500-5-7.500-5zM10 12.200a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400z',
  chevron: 'M7.5 4.5L13 10l-5.5 5.5',
  'chevron-down': 'M4.5 7.5L10 13l5.5-5.5',
  'chevron-left': 'M12 5l-5 5 5 5',
  // tabs
  tonight: 'M15.5 12.5A6 6 0 017.5 4.5a6 6 0 108 8z',
  diary: 'M5 3.5h9.5v13H5a1.5 1.5 0 01-1.5-1.5V5A1.5 1.5 0 015 3.5zM7 7h5M7 10h5',
  'up-next': 'M7 5.5v9l7-4.5z',
  tv: 'M3 5h14v9.5H3zM7 17h6',
  film: 'M3.5 4h13v12h-13zM6.5 4v12M13.5 4v12M3.5 8h3M3.5 12h3M13.5 8h3M13.5 12h3',
  user: 'M10 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3.5 17a6.5 6.5 0 0113 0',
  flame: 'M10 17.5c3 0 5-2 5-4.8 0-3.2-2.6-4.4-3.4-7.7-1.8 1.2-2.4 3-2.3 4.4-1-.6-1.6-1.6-1.8-2.7C5.9 8.4 5 10.4 5 12.7c0 2.8 2 4.8 5 4.8z',
  // A cog (Lucide's gear, ISC licence), drawn on a 24-unit grid: see GRID24.
  settings: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
} as const;

/** Icons drawn on a 24-unit grid instead of 20. */
const GRID24: ReadonlySet<string> = new Set(['settings']);

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  const filled = name.endsWith('-fill');
  return (
    <Svg width={size} height={size} viewBox={GRID24.has(name) ? '0 0 24 24' : '0 0 20 20'} accessible={false}>
      <Path
        d={PATHS[name]}
        fill={filled ? color : 'none'}
        stroke={color}
        strokeWidth={name === 'more' ? 3 : GRID24.has(name) ? 1.9 : 1.6}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </Svg>
  );
}
