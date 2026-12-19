import { downloadBlob } from '../composables/ui';
import { safeMediaURL } from './api';
import { imageFrames } from './canvasAlbum';
import type { Asset } from './types';

function extension(blob: Blob | undefined): string {
  if (blob?.type.includes('jpeg')) return 'jpg';
  if (blob?.type.includes('webp')) return 'webp';
  return 'png';
}

function fileName(id: string, index: number, blob: Blob | undefined): string {
  const suffix = index === 0 ? '' : `-${index + 1}`;
  return `olai-image-${id.slice(0, 8)}${suffix}.${extension(blob)}`;
}

async function saveFrame(frame: { blob?: Blob; url?: string }, name: string): Promise<boolean> {
  if (frame.blob) {
    downloadBlob(frame.blob, name);
    return true;
  }
  if (!frame.url) return false;
  try {
    const response = await fetch(safeMediaURL(frame.url), { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error();
    downloadBlob(await response.blob(), name);
    return true;
  } catch {
    const anchor = document.createElement('a');
    anchor.href = safeMediaURL(frame.url);
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.download = name;
    anchor.click();
    return false;
  }
}

/**
 * Downloads every frame of an image set.
 * Returns how many frames had to fall back to opening the original link, or -1 when there is nothing to save.
 */
export async function downloadImageAlbum(asset: Asset): Promise<number> {
  const frames = imageFrames(asset);
  if (!frames.length) return -1;
  let failed = 0;
  for (let index = 0; index < frames.length; index++) {
    if (index > 0) await new Promise(resolve => setTimeout(resolve, 300));
    const frame = frames[index];
    const saved = await saveFrame(frame, fileName(asset.id, index, frame.blob));
    if (!saved) failed++;
  }
  return failed;
}
