// Browser-side persistence transport. Only same-origin media handles are stored;
// OSS credentials, object keys and signed bucket URLs never enter this module.
import { t } from './i18n';
export const MEDIA_PATH = /^\/api\/media\/[a-f0-9-]{36}$/i;
export function isStoredMedia(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (MEDIA_PATH.test(value)) return true;
  try { const url = new URL(value); return url.origin === window.location.origin && !url.search && !url.hash && MEDIA_PATH.test(url.pathname); } catch { return false; }
}
const uploads = new WeakMap<Blob, Map<string, Promise<string>>>();
const generatedBlobs = new WeakMap<Blob, string>();
export function registerStoredBlob(blob: Blob, url: string | null) { if (url && isStoredMedia(url)) generatedBlobs.set(blob, url); }
async function resultURL(response: Response): Promise<string> {
  let body: any;
  try { body = await response.json(); } catch { throw new Error(t('媒体存储接口返回的数据无效。')); }
  if (!response.ok) throw new Error(body?.error?.message || t('媒体上传失败（HTTP {status}）。', { status: response.status }));
  if (!isStoredMedia(body.url)) throw new Error(t('媒体存储接口没有返回本站预览地址。'));
  return body.url;
}
export async function uploadMedia(blob: Blob, attachmentId: string, userId: string | null): Promise<string> {
  const stored = generatedBlobs.get(blob);
  if (stored) return stored;
  const key = `${userId || 'guest'}:${attachmentId}`;
  let cache = uploads.get(blob);
  if (!cache) { cache = new Map(); uploads.set(blob, cache); }
  let upload = cache.get(key);
  if (!upload) {
    upload = (async () => {
      const headers: Record<string, string> = { 'Content-Type': blob.type || 'application/octet-stream', 'X-Olai-Attachment-Id': attachmentId };
      if (userId) headers['X-Olai-User'] = userId;
      else headers['X-Olai-User'] = 'guest';
      return resultURL(await fetch('/api/media', { method: 'POST', body: blob, headers, credentials: 'same-origin', signal: AbortSignal.timeout(180_000) }));
    })();
    cache.set(key, upload);
    void upload.catch(() => cache!.delete(key));
  }
  return upload;
}
/** Decode a data: URL without fetch. The page CSP is connect-src 'self', which
 * blocks fetch() of data: and blob: URLs, so a captured video cover would fail
 * before the completed asset was written. */
export function blobFromDataURL(source: string): Blob {
  const comma = source.indexOf(',');
  if (comma < 0) throw new Error(t('本地媒体读取失败，原始数据仍保留在浏览器。'));
  const meta = source.slice(5, comma);
  const payload = source.slice(comma + 1);
  const mime = meta.split(';')[0] || 'application/octet-stream';
  if (/;base64/i.test(meta)) {
    const binary = atob(payload.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(payload)], { type: mime });
}
export function storeMediaSource(source: string, id: string, userId: string | null): Promise<string> {
  return persistSource(source, id, userId);
}
export async function persistSource(source: string, id: string, userId: string | null): Promise<string> {
  if (isStoredMedia(source)) return source;
  if (/^data:/i.test(source)) {
    return uploadMedia(blobFromDataURL(source), id, userId);
  }
  if (/^blob:/i.test(source)) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(t('本地媒体读取失败，原始数据仍保留在浏览器。'));
    return uploadMedia(await response.blob(), id, userId);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Olai-User': userId || 'guest' };
  return resultURL(await fetch('/api/media/import', { method: 'POST', headers, credentials: 'same-origin', signal: AbortSignal.timeout(180_000), body: JSON.stringify({ url: source, attachmentId: id }) }));
}
/** Handles every persisted media slot, including old Base64 snapshots and final
 * videos assembled in the browser. Does not mutate the local backup. */
export async function persistRecordMedia<T>(value: T, userId: string | null): Promise<T> {
  const row: any = { ...value };
  async function slot(target: any, blobKey: string, dataKey: string, urlKey: string, id: string) {
    const blob = target[blobKey];
    const url = target[urlKey];
    // A stored URL may accompany a downloaded Blob. Prefer its existing handle
    // rather than uploading the same generated object again.
    if (!isStoredMedia(url)) {
      if (blob instanceof Blob) target[urlKey] = await uploadMedia(blob, id, userId);
      else if (target[dataKey]) target[urlKey] = await persistSource(target[dataKey], id, userId);
      else if (typeof url === 'string' && url) target[urlKey] = await persistSource(url, id, userId);
    }
    delete target[blobKey]; delete target[dataKey];
  }
  await slot(row, 'blob', 'blobData', 'url', `${row.id}-media`);
  if (Array.isArray((value as { images?: unknown[] }).images)) {
    row.images = [];
    for (const [index, original] of (value as { images: unknown[] }).images.entries()) {
      const image = { ...(original as Record<string, unknown>) };
      const imageId = typeof image.id === 'string' && image.id ? image.id : String(index);
      await slot(image, 'blob', 'blobData', 'url', `${row.id}-${imageId}-image`);
      row.images.push(image);
    }
  }
  if (row.coverUrl) row.coverUrl = await persistSource(row.coverUrl, `${row.id}-cover`, userId);
  if (Array.isArray(row.shots)) {
    row.shots = [];
    for (const original of (value as any).shots) {
      const shot = { ...original };
      await slot(shot, 'keyframeBlob', 'keyframeBlobData', 'keyframeUrl', `${row.id}-${shot.id}-keyframe`);
      await slot(shot, 'videoBlob', 'videoBlobData', 'videoUrl', `${row.id}-${shot.id}-video`);
      row.shots.push(shot);
    }
  }
  await slot(row, 'musicBlob', 'musicBlobData', 'musicUrl', `${row.id}-music`);
  await slot(row, 'finalVideoBlob', 'finalVideoBlobData', 'finalVideoUrl', `${row.id}-final`);
  if (Array.isArray(row.nodes)) {
    row.nodes = [];
    for (const original of (value as { nodes?: unknown[] }).nodes || []) {
      const node = { ...(original as Record<string, unknown>) };
      const nodeId = typeof node.id === 'string' ? node.id : 'node';
      if (node.mediaBlob instanceof Blob) node.mediaUrl = await uploadMedia(node.mediaBlob, `${row.id}-${nodeId}-media`, userId);
      else if (typeof node.mediaUrl === 'string' && node.mediaUrl && !isStoredMedia(node.mediaUrl)) node.mediaUrl = await persistSource(node.mediaUrl, `${row.id}-${nodeId}-media`, userId);
      const meta = node.meta && typeof node.meta === 'object' ? { ...(node.meta as Record<string, unknown>) } : null;
      if (meta && typeof meta.mediaUrl === 'string' && meta.mediaUrl && !isStoredMedia(meta.mediaUrl)) {
        meta.mediaUrl = await persistSource(meta.mediaUrl, `${row.id}-${nodeId}-meta`, userId);
        node.meta = meta;
      }
      delete node.mediaBlob;
      row.nodes.push(node);
    }
  }
  // Text attachments are versioned by content and linked in the record too.
  for (const [field, extension] of [['lyrics', 'txt'], ['lrc', 'lrc']] as const) {
    if (typeof row[field] === 'string' && row[field]) row[`${field}Url`] = await uploadMedia(new Blob([row[field]], { type: extension === 'lrc' ? 'text/lrc' : 'text/plain;charset=utf-8' }), `${row.id}-${extension}`, userId);
  }
  return row;
}
/** Workflow editing/assembly needs Blobs, unlike lazy-loaded asset previews. */
export async function hydrateWorkflowMedia<T>(project: T): Promise<T> {
  const row: any = { ...project };
  const hydrate = async (target: any, blobKey: string, urlKey: string) => {
    if (target[blobKey] || !isStoredMedia(target[urlKey])) return;
    const response = await fetch(target[urlKey], { credentials: 'same-origin', signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(t('短片媒体读取失败，请重新同步后重试。'));
    target[blobKey] = await response.blob();
  };
  if (Array.isArray(row.shots)) row.shots = await Promise.all(row.shots.map(async (source: any) => {
    const shot = { ...source }; await hydrate(shot, 'keyframeBlob', 'keyframeUrl'); await hydrate(shot, 'videoBlob', 'videoUrl'); return shot;
  }));
  await hydrate(row, 'musicBlob', 'musicUrl'); await hydrate(row, 'finalVideoBlob', 'finalVideoUrl');
  return row;
}
