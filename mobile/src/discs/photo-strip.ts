import type { ImageKind } from './vocab';

/** A picture you added on this page: shown from the phone at once, dashed until it is uploaded. */
export type AddedPhoto = { key: string; uri: string; kind: ImageKind; releaseId: number; part: string; /** The pictures there were before it. */ before: ReadonlySet<number>; uploaded: boolean };

type Img = { id: number; kind: string; url: string; releaseId: number; part: string };
export type StripPhoto = { key: string; kind: string; part: string; image?: Img; /** The phone's own copy, for one just added. */ uri?: string; uploading: boolean };

/**
 * A disc's pictures with the ones being added in their place: after the
 * others of the same release. Once uploaded, the server's picture keeps the
 * added one's key, so nothing moves or flashes.
 */
export function photoStrip(images: readonly Img[], added: readonly AddedPhoto[]): StripPhoto[] {
  const mine = new Map<number, AddedPhoto>();
  const waiting: AddedPhoto[] = [];
  for (const a of added) {
    const im = images.find((i) => i.releaseId === a.releaseId && !a.before.has(i.id) && !mine.has(i.id));
    if (im) mine.set(im.id, a);
    else if (!a.uploaded) waiting.push(a);
  }
  const out: StripPhoto[] = images.map((im) => {
    const a = mine.get(im.id);
    return { key: a?.key ?? String(im.id), kind: im.kind, part: im.part, image: im, uri: a?.uri, uploading: false };
  });
  for (const a of waiting) {
    const after = images.findLastIndex((i) => i.releaseId === a.releaseId);
    // Several waiting ones keep the order they were added in.
    const at = after < 0 ? out.length : out.findIndex((o) => o.image === images[after]) + 1;
    let i = at;
    while (out[i]?.uploading) i++;
    out.splice(i, 0, { key: a.key, kind: a.kind, part: a.part, uri: a.uri, uploading: true });
  }
  return out;
}
