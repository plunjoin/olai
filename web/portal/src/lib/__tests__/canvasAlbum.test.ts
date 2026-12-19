import { describe, expect, it } from 'vitest';
import { ALBUM_LIMIT, mergeAlbum, type AlbumShot } from '../canvasAlbum';
import type { Asset } from '../types';

function shot(nodeId: string, title: string, extra: Partial<AlbumShot> = {}): AlbumShot {
  return {
    albumId: 'album-1',
    nodeId,
    blob: new Blob([nodeId], { type: 'image/png' }),
    url: `/api/media/${nodeId}`,
    title,
    prompt: `${title}的提示词`,
    width: 800,
    height: 800,
    aspectRatio: '1:1',
    size: '1K',
    ...extra,
  };
}

describe('mergeAlbum', () => {
  it('uses the first successful frame as the cover and drops the result index from the title', () => {
    const { asset, filed } = mergeAlbum(undefined, shot('node-a', '白底棚拍 1'));
    expect(filed).toBe(true);
    expect(asset.id).toBe('album-1');
    expect(asset.title).toBe('白底棚拍');
    expect(asset.prompt).toBe('白底棚拍 1的提示词');
    expect(asset.coverNodeId).toBe('node-a');
    expect(asset.images).toBeUndefined();
    expect(asset.options.n).toBe(1);
    expect(asset.blob).toBeInstanceOf(Blob);
    expect(asset.visibility).toBe('private');
  });

  it('appends a new frame, replaces the same node, and keeps the cover when that node is retried', () => {
    const first = mergeAlbum(undefined, shot('node-a', '白底棚拍 1')).asset;
    const second = mergeAlbum(first, shot('node-b', '绿色自然 2', { width: 900, height: 1200 })).asset;
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.title).toBe('白底棚拍');
    expect(second.prompt).toBe(first.prompt);
    expect(second.blob).toBe(first.blob);
    expect(second.images).toHaveLength(1);
    expect(second.images?.[0].id).toBe('node-b');
    expect(second.images?.[0].imageWidth).toBe(900);
    expect(second.options.n).toBe(2);

    const replaced = mergeAlbum(second, shot('node-b', '绿色自然 2', { url: '/api/media/replaced' })).asset;
    expect(replaced.images).toHaveLength(1);
    expect(replaced.images?.[0].url).toBe('/api/media/replaced');
    expect(replaced.options.n).toBe(2);
    expect(replaced.blob).toBe(first.blob);

    const cover = mergeAlbum(replaced, shot('node-a', '白底棚拍 1', { url: '/api/media/cover-2', width: 640, height: 480 })).asset;
    expect(cover.url).toBe('/api/media/cover-2');
    expect(cover.imageWidth).toBe(640);
    expect(cover.imageHeight).toBe(480);
    expect(cover.images).toHaveLength(1);
    expect(cover.options.n).toBe(2);
    expect(cover.createdAt).toBe(first.createdAt);
  });

  it('keeps tags and visibility, and refuses to grow past the cap', () => {
    let asset: Asset = {
      ...mergeAlbum(undefined, shot('cover', '生成结果 1')).asset,
      tags: ['耳饰'],
      visibility: 'public',
    };
    for (let index = 0; index < ALBUM_LIMIT - 1; index++) {
      asset = mergeAlbum(asset, shot(`extra-${index}`, `细节特写 ${index + 1}`)).asset;
    }
    expect(asset.images).toHaveLength(ALBUM_LIMIT - 1);
    expect(asset.options.n).toBe(ALBUM_LIMIT);
    expect(asset.tags).toEqual(['耳饰']);
    expect(asset.visibility).toBe('public');
    const overflow = mergeAlbum(asset, shot('overflow', '细节特写 99'));
    expect(overflow.filed).toBe(false);
    expect(overflow.asset).toBe(asset);
    const retry = mergeAlbum(asset, shot('extra-0', '细节特写 1', { url: '/api/media/kept' }));
    expect(retry.filed).toBe(true);
    expect(retry.asset.images).toHaveLength(ALBUM_LIMIT - 1);
    expect(retry.asset.images?.[0].url).toBe('/api/media/kept');
  });
});
