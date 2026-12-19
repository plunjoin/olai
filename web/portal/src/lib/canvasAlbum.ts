import type { Asset, AssetImage } from './types';

/** One cover plus extras. A canvas run is at most 20 images; the spare slots are for 再生成一张. */
export const ALBUM_LIMIT = 24;

export interface AlbumShot {
  albumId: string;
  nodeId: string;
  blob: Blob;
  url?: string;
  title?: string;
  prompt?: string;
  width?: number;
  height?: number;
  aspectRatio?: string;
  size?: string;
}

export interface AlbumMerge {
  asset: Asset;
  /** False when the set is already full and this frame was not a replacement. */
  filed: boolean;
}

const queues = new Map<string, Promise<unknown>>();

/** Serializes read-modify-write of one album. Canvas runs file two scenes at once. */
export function withAlbumLock<T>(albumId: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(albumId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(albumId, run);
  void run.finally(() => {
    if (queues.get(albumId) === run) queues.delete(albumId);
  });
  return run;
}

/** Result titles look like "白底棚拍 1". The work title keeps the scene name only. */
export function albumTitle(title: string): string {
  const trimmed = title.trim();
  const stripped = trimmed.replace(/\s+\d+$/u, '').trim();
  return stripped || trimmed;
}

function sized(width?: number, height?: number): { imageWidth?: number; imageHeight?: number } {
  return width && height ? { imageWidth: width, imageHeight: height } : {};
}

function frameOf(shot: AlbumShot): AssetImage {
  return {
    id: shot.nodeId,
    ...(shot.url ? { url: shot.url } : {}),
    blob: shot.blob,
    ...(shot.title ? { title: shot.title } : {}),
    ...(shot.prompt ? { prompt: shot.prompt } : {}),
    ...sized(shot.width, shot.height),
  };
}

function withFrameMedia(asset: Asset, shot: AlbumShot): Asset {
  const next: Asset = { ...asset, blob: shot.blob, ...sized(shot.width, shot.height) };
  if (shot.url) next.url = shot.url;
  else delete next.url;
  if (!shot.width || !shot.height) {
    delete next.imageWidth;
    delete next.imageHeight;
  }
  return next;
}

/**
 * Files one canvas result into the product set.
 * The first successful frame is the cover; a later frame with the same node id replaces that slot.
 */
export function mergeAlbum(existing: Asset | undefined, shot: AlbumShot): AlbumMerge {
  const title = albumTitle(shot.title || '');
  if (existing && existing.kind !== 'image') return { asset: existing, filed: false };
  if (!existing) {
    return {
      filed: true,
      asset: {
        id: shot.albumId,
        kind: 'image',
        status: 'completed',
        visibility: 'private',
        createdAt: Date.now(),
        ...(title ? { title } : {}),
        prompt: shot.prompt ?? '',
        options: {
          ...(shot.aspectRatio ? { aspect_ratio: shot.aspectRatio } : {}),
          ...(shot.size ? { image_size: shot.size } : {}),
          n: 1,
        },
        blob: shot.blob,
        ...(shot.url ? { url: shot.url } : {}),
        coverNodeId: shot.nodeId,
        ...sized(shot.width, shot.height),
      },
    };
  }
  const images = (existing.images ?? []).map(image => ({ ...image }));
  const named = existing.title?.trim() ? existing : { ...existing, ...(title ? { title } : {}) };
  const isCover = named.coverNodeId === shot.nodeId || (!named.coverNodeId && images.length === 0);
  if (isCover) {
    return {
      filed: true,
      asset: {
        ...withFrameMedia(named, shot),
        coverNodeId: shot.nodeId,
        prompt: shot.prompt ?? named.prompt,
        options: {
          ...named.options,
          ...(shot.aspectRatio ? { aspect_ratio: shot.aspectRatio } : {}),
          ...(shot.size ? { image_size: shot.size } : {}),
          n: 1 + images.length,
        },
      },
    };
  }
  const index = images.findIndex(image => image.id === shot.nodeId);
  if (index >= 0) images[index] = frameOf(shot);
  else if (1 + images.length >= ALBUM_LIMIT) return { asset: existing, filed: false };
  else images.push(frameOf(shot));
  return {
    filed: true,
    asset: {
      ...named,
      images,
      options: { ...named.options, n: 1 + images.length },
    },
  };
}

/** Cover first, then each extra that still has bytes or a URL. */
export function imageFrames(asset: Pick<Asset, 'kind' | 'blob' | 'url' | 'images'>): { blob?: Blob; url?: string }[] {
  const frames: { blob?: Blob; url?: string }[] = [];
  if (asset.blob || asset.url) frames.push({ blob: asset.blob, url: asset.url });
  if (asset.kind !== 'image') return frames;
  for (const image of asset.images ?? []) {
    if (image.blob || image.url) frames.push({ blob: image.blob, url: image.url });
  }
  return frames;
}
