import { type AddedPhoto, photoStrip } from '@/discs/photo-strip';

const img = (id: number, releaseId = 1) => ({ id, kind: 'front', url: `/i/${id}`, releaseId, part: '' });
const add = (key: string, patch: Partial<AddedPhoto> = {}): AddedPhoto => ({ key, uri: `file://${key}`, kind: 'back', releaseId: 1, part: '', before: new Set([1, 2]), uploaded: false, ...patch });

describe('photoStrip', () => {
  const images = [img(1), img(2), img(9, 5)];

  it('opens a place for a new picture after the others of its release', () => {
    expect(photoStrip(images, [add('n')]).map((p) => [p.key, p.uploading])).toEqual([['1', false], ['2', false], ['n', true], ['9', false]]);
  });

  it("hands its place and key to the server's picture", () => {
    const out = photoStrip([img(1), img(2), img(3), img(9, 5)], [add('n', { uploaded: true })]);
    expect(out[2]).toMatchObject({ key: 'n', uri: 'file://n', uploading: false, image: { id: 3 } });
  });

  it('drops it when that picture is deleted, and shows one on a disc with none', () => {
    expect(photoStrip(images, [add('n', { uploaded: true })])).toHaveLength(3);
    expect(photoStrip([], [add('n', { before: new Set() })])).toHaveLength(1);
  });
});
