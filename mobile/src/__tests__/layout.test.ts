import { posterGrid } from '@/layout/grid';
import { windowClass } from '@/layout/window-class';
import { resolveScheme } from '@/theme';
import { tokens } from '@/theme/tokens';

test('window classes follow the Material breakpoints', () => {
  expect(windowClass(360)).toBe('compact'); // phone, Fold cover screen
  expect(windowClass(599)).toBe('compact');
  expect(windowClass(600)).toBe('medium'); // unfolded book foldable, small tablet
  expect(windowClass(839)).toBe('medium');
  expect(windowClass(840)).toBe('expanded');
});

test('the theme is dark first', () => {
  expect(resolveScheme('system', null)).toBe('dark');
  expect(resolveScheme('system', 'dark')).toBe('dark');
  expect(resolveScheme('system', 'light')).toBe('light');
  expect(resolveScheme('light', 'dark')).toBe('light');
  expect(Object.keys(tokens.dark)).toEqual(Object.keys(tokens.light));
  expect(tokens.dark.accentYours).toBe('#ff8a4c');
});

test('the poster grid fits between the actual side paddings', () => {
  // 390 wide, 16 each side plus a 47 pt landscape cutout on the left.
  const { cols, tileWidth } = posterGrid(390, 16 + 47, 16, 12);
  expect(cols * tileWidth + 12 * (cols - 1)).toBeLessThanOrEqual(390 - 16 - 47 - 16);
  // Same paddings both sides: as before.
  expect(posterGrid(390, 16, 16, 12)).toEqual({ cols: 3, tileWidth: Math.floor((358 - 24) / 3) });
});

test('a grid not laid out yet (width 0) has no negative tile width', () => {
  expect(posterGrid(0, 16, 16, 12)).toEqual({ cols: 3, tileWidth: 0 });
});
