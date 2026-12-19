import type { CanvasNode, CanvasProject } from './canvas';
import { albumTitle, mergeAlbum, withAlbumLock } from './canvasAlbum';
import { canvases, put, remove } from './storage';
import type { Asset } from './types';

type ResultNode = CanvasNode & { type: 'result' };

export function canvasResults(nodes: CanvasNode[]): ResultNode[] {
  return nodes.filter((node): node is ResultNode => node.type === 'result' && !!node.data.mediaId && !node.data.hidden);
}

/** Prefer an album that already holds extra frames, then a published work, then the first result. */
export function chooseCanvasAlbum(results: ResultNode[], assets: Asset[]): string | undefined {
  const ids = [...new Set(results.map(node => node.data.assetId).filter((id): id is string => !!id))];
  const known = ids.map(id => assets.find(asset => asset.id === id)).filter((asset): asset is Asset => !!asset && asset.kind === 'image');
  const album = known.find(asset => (asset.images?.length ?? 0) > 0);
  if (album) return album.id;
  const published = known.find(asset => asset.visibility === 'public');
  if (published) return published.id;
  return known[0]?.id ?? ids[0];
}

function frameFromAsset(asset: Asset | undefined, nodeId: string): { blob?: Blob; url?: string; title?: string; prompt?: string; width?: number; height?: number } | undefined {
  if (!asset || asset.kind !== 'image') return undefined;
  const extra = asset.images?.find(image => image.id === nodeId);
  if (extra) return { blob: extra.blob, url: extra.url, title: extra.title, prompt: extra.prompt, width: extra.imageWidth, height: extra.imageHeight };
  if (asset.coverNodeId && asset.coverNodeId !== nodeId && (asset.images?.length ?? 0) > 0) return undefined;
  return { blob: asset.blob, url: asset.url, title: asset.title, prompt: asset.prompt, width: asset.imageWidth, height: asset.imageHeight };
}

export async function syncCanvasAlbum(project: CanvasProject, assets: Asset[], user: string | null, readMedia: (id: string) => Promise<Blob>): Promise<{ assets: Asset[]; project: CanvasProject; changed: boolean }> {
  const results = canvasResults(project.nodes);
  if (results.length < 2) return { assets, project, changed: false };
  const albumId = chooseCanvasAlbum(results, assets);
  if (!albumId) return { assets, project, changed: false };
  const sourceIds = [...new Set(results.map(node => node.data.assetId).filter((id): id is string => !!id))];
  const alreadyGrouped = sourceIds.length === 1 && sourceIds[0] === albumId;
  const album = assets.find(asset => asset.id === albumId);
  const frameCount = album ? 1 + (album.images?.length ?? 0) : 0;
  if (alreadyGrouped && frameCount >= results.length) return { assets, project, changed: false };

  return withAlbumLock(albumId, async () => {
    let nextAssets = assets;
    let merged = nextAssets.find(asset => asset.id === albumId);
    for (const node of results) {
      const source = node.data.assetId ? nextAssets.find(asset => asset.id === node.data.assetId) : undefined;
      const fromAsset = source ? frameFromAsset(source, node.id) : frameFromAsset(merged, node.id);
      let blob = fromAsset?.blob;
      let url = fromAsset?.url;
      if (!blob && node.data.mediaId) {
        try { blob = await readMedia(node.data.mediaId); } catch { blob = undefined; }
      }
      if (!blob && url) {
        try {
          const response = await fetch(url);
          if (response.ok) blob = await response.blob();
        } catch { /* Keep the URL when the bytes cannot be read again. */ }
      }
      if (!url && node.data.mediaId && !node.data.mediaId.startsWith('local_')) url = `/api/media/${node.data.mediaId}`;
      if (!blob && !url) continue;
      const shotBlob = blob as Blob;
      const result = mergeAlbum(merged, {
        albumId,
        nodeId: node.id,
        blob: shotBlob,
        url,
        title: node.data.title || fromAsset?.title,
        prompt: node.data.prompt || fromAsset?.prompt,
        width: fromAsset?.width,
        height: fromAsset?.height,
        aspectRatio: node.data.params?.aspectRatio,
        size: node.data.params?.size,
      });
      if (result.filed) merged = result.asset;
    }
    if (!merged) return { assets, project, changed: false };
    if (merged.title) merged = { ...merged, title: albumTitle(merged.title) };
    const published = sourceIds.some(id => nextAssets.find(asset => asset.id === id)?.visibility === 'public');
    if (published) merged = { ...merged, visibility: 'public' };
    await put('assets', merged, user);
    nextAssets = [merged, ...nextAssets.filter(asset => asset.id !== albumId)];

    let changedNodes = false;
    const nodes = project.nodes.map(node => {
      if (node.type !== 'result' || !results.some(result => result.id === node.id) || node.data.assetId === albumId) return node;
      changedNodes = true;
      return { ...node, data: { ...node.data, assetId: albumId } };
    });
    const nextProject = changedNodes ? { ...project, nodes, updatedAt: Date.now() } : project;
    if (changedNodes) await canvases.save(nextProject, user);

    const referencedElsewhere = new Set<string>();
    const projects = await canvases.list(user);
    for (const other of projects) {
      if (other.id === project.id) continue;
      for (const node of canvasResults(other.nodes)) if (node.data.assetId) referencedElsewhere.add(node.data.assetId);
    }
    for (const id of sourceIds) {
      if (id === albumId || referencedElsewhere.has(id)) continue;
      await remove('assets', id);
      nextAssets = nextAssets.filter(asset => asset.id !== id);
    }
    return { assets: nextAssets, project: nextProject, changed: true };
  });
}

export async function syncAllCanvasAlbums(user: string | null, assets: Asset[]): Promise<Asset[]> {
  let next = assets;
  const projects = await canvases.list(user);
  for (const project of projects) {
    const synced = await syncCanvasAlbum(project, next, user, id => canvases.readMedia(id, user));
    next = synced.assets;
  }
  return next;
}
