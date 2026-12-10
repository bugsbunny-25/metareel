/**
 * Columns and tile width for a poster grid in a container `width` wide with
 * the given side paddings (which differ: a landscape cutout or a rail adds to
 * one side only). 3 to 8 columns of at least 104 pt.
 */
export function posterGrid(width: number, padLeft: number, padRight: number, gap: number) {
  const inner = Math.max(0, width - padLeft - padRight);
  const cols = Math.max(3, Math.min(8, Math.floor((inner + gap) / (104 + gap))));
  const tileWidth = Math.floor((inner - gap * (cols - 1)) / cols);
  return { cols, tileWidth };
}
