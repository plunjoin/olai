import { describe, expect, it } from 'vitest';
import { chooseCanvasAlbum, canvasResults } from '../canvasAlbumSync';
import type { CanvasNode } from '../canvas';
import type { Asset } from '../types';

function result(id: string, assetId?: string): CanvasNode {
  return { id, type: 'result', position: { x: 0, y: 0 }, data: { mediaId: `media-${id}`, assetId, title: id } };
}
function asset(id: string, extra: Partial<Asset> = {}): Asset {
  return { id, kind: 'image', prompt: '', createdAt: 1, status: 'completed', options: {}, ...extra };
}

describe('chooseCanvasAlbum', () => {
  it('keeps one album for results that were saved as separate works', () => {
    const results = canvasResults([result('a', 'asset-a'), result('b', 'asset-b'), result('c', 'asset-c')]);
    expect(chooseCanvasAlbum(results, [asset('asset-a'), asset('asset-b'), asset('asset-c')])).toBe('asset-a');
  });

  it('prefers a published work so grouping does not drop it from the plaza', () => {
    const results = canvasResults([result('a', 'asset-a'), result('b', 'asset-b')]);
    expect(chooseCanvasAlbum(results, [asset('asset-a', { visibility: 'private' }), asset('asset-b', { visibility: 'public' })])).toBe('asset-b');
  });

  it('prefers the work that already contains extra frames', () => {
    const results = canvasResults([result('a', 'asset-a'), result('b', 'album')]);
    expect(chooseCanvasAlbum(results, [
      asset('asset-a'),
      asset('album', { images: [{ id: 'b', url: '/api/media/b' }] }),
    ])).toBe('album');
  });
});
