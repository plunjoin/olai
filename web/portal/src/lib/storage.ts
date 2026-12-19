import { openDB, type IDBPDatabase } from 'idb';
import { t, tIn } from './i18n';
import { DEFAULT_SETTINGS, type Asset, type Conversation, type Settings } from './types';
import { accountRequest, type AccountState } from './account';
import type { VideoWorkflowProject } from './videoWorkflow';
import type { FilmCanvasProject } from './filmCanvas';
import { scrubRecordPrivacy } from './recordPrivacy';
import { blobFromDataURL, hydrateWorkflowMedia, persistRecordMedia } from './mediaStorage';
import { canvasRepository } from './canvasStorage';

let database: Promise<IDBPDatabase> | undefined;
export let storageMode: 'indexeddb' | 'localstorage' | 'cloud' = 'indexeddb';
let accountId: string | null = null;
let ossStorage = false;
const pending = new Map<string, Promise<void>>();
export async function initializeStorage(): Promise<AccountState> {
  const state = await accountRequest('me');
  accountId = state.user?.id || null;
  ossStorage = state.mediaStorage === 'oss';
  storageMode = accountId ? 'cloud' : 'indexeddb';
  return state;
}
async function cloudJSON(path: string, init: RequestInit = {}, userId = accountId) {
  const headers = new Headers(init.headers);
  headers.set('X-Olai-User', userId!);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin', signal: init.signal || AbortSignal.timeout(60_000) });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error(t('云端记录接口未返回 JSON（HTTP {status}），请检查服务配置。', { status: response.status }));
  let data;
  try { data = await response.json(); } catch { throw new Error(t('云端记录接口返回的数据格式无效。')); }
  if (!response.ok) throw new Error(t('{error}（HTTP {status}）', { error: data?.error?.message || t('云端保存失败。'), status: response.status }));
  return data;
}
async function cloudRequest(store: string, init: RequestInit = {}, id?: string, userId = accountId, importing = false) {
  const query = importing ? '?import=guest' : id ? `?id=${encodeURIComponent(id)}` : '';
  return cloudJSON(`/api/records/${store}${query}`, init, userId);
}
function enqueue(key: string, write: () => Promise<void>): Promise<void> {
  const next = (pending.get(key) || Promise.resolve()).catch(() => {}).then(write);
  pending.set(key, next);
  void next.finally(() => { if (pending.get(key) === next) pending.delete(key); }).catch(() => {});
  return next;
}
export async function flushStorage() { await Promise.all([...pending.values()]); }

/** Publishes or withdraws one of the signed-in owner's works. The server key
 * is derived from the record id, so no gallery alias is needed. */
export async function setAssetVisibility(id: string, visibility: 'public' | 'private'): Promise<'public' | 'private'> {
  if (!accountId) throw new Error(t('登录后才能发布作品。'));
  await flushStorage();
  const data = await cloudJSON(`/api/records/assets/${encodeURIComponent(id)}/visibility`, {
    method: 'PUT',
    body: JSON.stringify({ visibility }),
  }, accountId);
  return data?.visibility === 'private' ? 'private' : 'public';
}
async function openWithTimeout(name: string, version: number, options?: Parameters<typeof openDB>[2], timeoutMs = 2500) {
  return Promise.race([
    openDB(name, version, options),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('IndexedDB timeout')), timeoutMs)),
  ]);
}

async function db() {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    if (!accountId) storageMode = 'localstorage';
    return null;
  }
  database ??= openWithTimeout('olai', 4, {
    upgrade(db, oldVersion) {
      if (!db.objectStoreNames.contains('conversations')) db.createObjectStore('conversations', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (oldVersion < 2 && !db.objectStoreNames.contains('workflows')) {
        db.createObjectStore('workflows', { keyPath: 'id' });
      }
      if (oldVersion < 3) db.createObjectStore('canvases', { keyPath: 'id' });
      if (oldVersion < 4) db.createObjectStore('canvasMedia');
    },
    blocking() {
      void database?.then(connection => connection.close());
      database = undefined;
    },
  });
  try {
    const databaseInstance = await database;
    try {
      const existing = await databaseInstance.getAll('conversations');
      if (existing.length === 0 && indexedDB.databases) {
        const dbs = await Promise.race([
          indexedDB.databases(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('databases timeout')), 1000)),
        ]).catch(() => []);
        if (dbs.some(d => d.name === 'john-ai-studio')) {
          const oldDb = await openWithTimeout('john-ai-studio', 1, undefined, 1000);
          const oldConvs = await oldDb.getAll('conversations');
          const oldAssets = await oldDb.getAll('assets');
          for (const c of oldConvs) await databaseInstance.put('conversations', scrubRecordPrivacy(c));
          for (const a of oldAssets) await databaseInstance.put('assets', scrubRecordPrivacy(a));
          oldDb.close();
        }
      }
    } catch { /* Migration is best-effort */ }
    return databaseInstance;
  } catch {
    database = undefined; // A blocked upgrade can succeed on an explicit retry.
    if (!accountId) storageMode = 'localstorage';
    return null;
  }
}
export const canvases = canvasRepository({ db, enqueue, cloudRequest, usesOSS: () => ossStorage, encodeBlob });

async function encodeBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject; reader.readAsDataURL(blob);
  });
}
async function encodeImageList(images: unknown): Promise<unknown> {
  if (!Array.isArray(images)) return images;
  return Promise.all(images.map(async image => {
    if (!image || typeof image !== 'object') return image;
    const copy = { ...(image as Record<string, unknown>) };
    if (copy.blob instanceof Blob) {
      copy.blobData = await encodeBlob(copy.blob);
      delete copy.blob;
    }
    if (typeof copy.url === 'string' && copy.url.startsWith('blob:')) delete copy.url;
    return copy;
  }));
}
function decodeImageList(row: { images?: unknown }) {
  if (!Array.isArray(row.images)) return;
  for (const image of row.images) {
    if (!image || typeof image !== 'object') continue;
    const frame = image as { blob?: Blob; blobData?: unknown };
    if (typeof frame.blobData !== 'string') continue;
    try { frame.blob = blobFromDataURL(frame.blobData); } catch { /* Keep url when the inline copy cannot be read. */ }
    delete frame.blobData;
  }
}
type WorkflowRecord = VideoWorkflowProject | FilmCanvasProject;
type LocalRecord = (Conversation | Asset | WorkflowRecord) & { linkedAccountId?: string; blobData?: string };
async function localRecords(store: 'conversations' | 'assets' | 'workflows'): Promise<LocalRecord[]> {
  purgeLegacySettings();
  const database = await db();
  if (database) {
    const rows = await database.getAll(store);
    const clean = scrubRecordPrivacy(rows);
    for (let i = 0; i < rows.length; i++) if (clean[i] !== rows[i]) await database.put(store, clean[i]);
    return clean;
  }
  const rows = JSON.parse(localStorage.getItem(`olai.${store}`) || localStorage.getItem(`studio.${store}`) || '[]');
  const clean = scrubRecordPrivacy(rows);
  localStorage.setItem(`olai.${store}`, JSON.stringify(clean));
  localStorage.removeItem(`studio.${store}`);
  return clean;
}
async function linkLocalRecord(store: 'conversations' | 'assets' | 'workflows', value: LocalRecord, userId: string) {
  const database = await db();
  if (database) {
    // Keep the original local snapshot as a backup, and claim only this revision.
    const transaction = database.transaction(store, 'readwrite');
    const current = await transaction.store.get(value.id);
    if (current && !current.linkedAccountId && JSON.stringify(current) === JSON.stringify(value) && (!('blob' in value) || current.blob?.size === value.blob?.size)) {
      await transaction.store.put({ ...current, linkedAccountId: userId });
    }
    await transaction.done;
    return;
  }
  const rows = await localRecords(store);
  const current = rows.find(row => row.id === value.id);
  if (current && !current.linkedAccountId && JSON.stringify(current) === JSON.stringify(value)) {
    current.linkedAccountId = userId;
    localStorage.setItem(`olai.${store}`, JSON.stringify(rows));
  }
}
const MAX_RECORD_BYTES = 64 * 1024 * 1024;
async function recordBody(value: Conversation | Asset | WorkflowRecord | LocalRecord, userId = accountId) {
  if (ossStorage) {
    const item = { ...await persistRecordMedia(scrubRecordPrivacy(value), userId) } as Record<string, unknown>;
    delete item.linkedAccountId;
    // Visibility is server state changed only through the publish endpoint, so
    // a stale full-record save can never republish or withdraw a work.
    if ('kind' in value && 'prompt' in value) delete item.visibility;
    const body = JSON.stringify(item);
    if (new Blob([body]).size > MAX_RECORD_BYTES) throw new Error(t('记录正文超过 64 MB，请先下载备份。'));
    return body;
  }
  if ('blob' in value && value.blob && Math.ceil(value.blob.size / 3) * 4 > MAX_RECORD_BYTES) {
    throw new Error(t('文件编码后超过单条记录 64 MB 的上限，请先下载备份。'));
  }
  value = scrubRecordPrivacy(value);
  const item: Record<string, unknown> = { ...value };
  delete item.linkedAccountId;
  // Visibility is server state changed only through the publish endpoint, so a
  // stale full-record save can never republish or withdraw a work.
  if ('kind' in value && 'prompt' in value) delete item.visibility;
  if ('blob' in value && value.blob) { item.blobData = await encodeBlob(value.blob); delete item.blob; }
  if ('images' in value && Array.isArray(value.images)) item.images = await encodeImageList(value.images);

  // Handle workflow project blobs
  if ('shots' in value && Array.isArray(value.shots)) {
    item.shots = await Promise.all(value.shots.map(async (shot: any) => {
      const shotCopy = { ...shot };
      if (shot.keyframeBlob) {
        shotCopy.keyframeBlobData = await encodeBlob(shot.keyframeBlob);
        delete shotCopy.keyframeBlob;
      }
      if (shot.videoBlob) {
        shotCopy.videoBlobData = await encodeBlob(shot.videoBlob);
        delete shotCopy.videoBlob;
      }
      if (typeof shotCopy.keyframeUrl === 'string' && shotCopy.keyframeUrl.startsWith('blob:')) delete shotCopy.keyframeUrl;
      if (typeof shotCopy.videoUrl === 'string' && shotCopy.videoUrl.startsWith('blob:')) delete shotCopy.videoUrl;
      return shotCopy;
    }));
  }
  if ('musicBlob' in value && value.musicBlob) {
    item.musicBlobData = await encodeBlob(value.musicBlob);
    delete item.musicBlob;
  }
  if ('finalVideoBlob' in value && value.finalVideoBlob) {
    item.finalVideoBlobData = await encodeBlob(value.finalVideoBlob);
    delete item.finalVideoBlob;
  }
  if (typeof item.url === 'string' && item.url.startsWith('blob:')) delete item.url;
  if (typeof item.musicUrl === 'string' && item.musicUrl.startsWith('blob:')) delete item.musicUrl;
  if (typeof item.finalVideoUrl === 'string' && item.finalVideoUrl.startsWith('blob:')) delete item.finalVideoUrl;
  stripFilmNodes(item);

  const body = JSON.stringify(item);
  if (new Blob([body]).size > MAX_RECORD_BYTES) throw new Error(t('记录包含媒体编码后超过 64 MB 的上限，请先下载备份。'));
  return body;
}
export interface GuestSyncReport {
  synced: { conversations: string[]; assets: string[]; workflows: string[]; canvases: string[] };
  failures: string[];
  deviceOnly: boolean;
}
let guestSync: Promise<GuestSyncReport> | undefined;
export function syncGuestRecords(userId: string): Promise<GuestSyncReport> {
  // Serialize imports within a page. Server-side insert-if-absent also makes
  // retries and concurrent tabs safe without overwriting existing cloud edits.
  const importRecords = async () => {
    const report: GuestSyncReport = { synced: { conversations: [], assets: [], workflows: [], canvases: [] }, failures: [], deviceOnly: false };
    await flushStorage();
    for (const store of ['conversations', 'assets', 'workflows'] as const) {
      const records = await localRecords(store);
      for (const value of records) {
        if (value.linkedAccountId) continue;
        try {
          await cloudRequest(store, { method: 'PUT', body: await recordBody(value, userId) }, undefined, userId, true);
          await linkLocalRecord(store, value, userId);
          report.synced[store].push(value.id);
        } catch (error) {
          const label = 'title' in value ? value.title : value.prompt;
          const detail = error instanceof Error && error.name === 'TimeoutError' ? t('上传超时，请检查网络后重试。') : error instanceof Error ? error.message : t('请重试。');
          report.failures.push(t('游客{item}「{name}」同步未完成，未同步的内容仍保留在本地。{detail}', { item: store === 'conversations' ? t('会话') : tIn('errors', '作品'), name: label?.slice(0, 30) || value.id, detail }));
        }
      }
      // Migrate legacy media already stored inline in the account database.
      // The server uses an optimistic revision check, never blind overwrites.
      if (ossStorage) {
        try {
          const migrated = await cloudRequest(store, { method: 'POST' }, undefined, userId);
          if (Array.isArray(migrated.failures)) report.failures.push(...migrated.failures);
          if (Array.isArray(migrated.migratedIds)) report.synced[store].push(...migrated.migratedIds);
        } catch (error) {
          report.failures.push(t('账号附件迁移未完成：{detail}', { detail: error instanceof Error ? error.message : t('请重试。') }));
        }
      }
    }
    try {
      report.deviceOnly = await canvases.importGuest(userId, report.synced.canvases, report.failures);
    } catch (error) {
      report.failures.push(t('游客画布同步未完成，本机内容已保留。{detail}', { detail: error instanceof Error ? error.message : t('请重试。') }));
    }
    return report;
  };
  const sync = (guestSync || Promise.resolve()).catch(() => {}).then(async () => {
    if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('olai-guest-import', importRecords);
    return importRecords();
  });
  guestSync = sync;
  void sync.finally(() => { if (guestSync === sync) guestSync = undefined; }).catch(() => {});
  return sync;
}
export async function getAll<T>(store: 'conversations' | 'assets' | 'workflows'): Promise<T[]> {
  if (accountId) {
    const { records: rawRecords } = await cloudRequest(store);
    const records = scrubRecordPrivacy(rawRecords);
    if (store === 'assets') for (const row of records) {
      if (row.blobData) { row.blob = blobFromDataURL(row.blobData); delete row.blobData; }
      decodeImageList(row);
    }
    if (store === 'workflows') for (const row of records) {
      // Restore blobs from blobData for workflow shots and media
      if (row.shots) {
        for (const shot of row.shots) {
          if (shot.keyframeBlobData) {
            shot.keyframeBlob = await (await fetch(shot.keyframeBlobData)).blob();
            delete shot.keyframeBlobData;
          }
          if (shot.videoBlobData) {
            shot.videoBlob = await (await fetch(shot.videoBlobData)).blob();
            delete shot.videoBlobData;
          }
        }
      }
      if (row.musicBlobData) {
        row.musicBlob = await (await fetch(row.musicBlobData)).blob();
        delete row.musicBlobData;
      }
      if (row.finalVideoBlobData) {
        row.finalVideoBlob = await (await fetch(row.finalVideoBlobData)).blob();
        delete row.finalVideoBlobData;
      }
    }
    if (store === 'workflows' && ossStorage) return Promise.all(records.map((row: VideoWorkflowProject) => hydrateWorkflowMedia(row))) as Promise<T[]>;
    return records;
  }
  const rows = (await localRecords(store)).filter(row => !row.linkedAccountId);
  if (store === 'assets') for (const row of rows) if ('kind' in row && !('messages' in row)) {
    if (row.blobData) { row.blob = blobFromDataURL(row.blobData); delete row.blobData; }
    decodeImageList(row);
  }
  if (store === 'workflows') for (const row of rows as any[]) {
    if (row.shots) {
      for (const shot of row.shots) {
        if (shot.keyframeBlobData) {
          shot.keyframeBlob = await (await fetch(shot.keyframeBlobData)).blob();
          delete shot.keyframeBlobData;
        }
        if (shot.videoBlobData) {
          shot.videoBlob = await (await fetch(shot.videoBlobData)).blob();
          delete shot.videoBlobData;
        }
      }
    }
    if (row.musicBlobData) {
      row.musicBlob = await (await fetch(row.musicBlobData)).blob();
      delete row.musicBlobData;
    }
    if (row.finalVideoBlobData) {
      row.finalVideoBlob = await (await fetch(row.finalVideoBlobData)).blob();
      delete row.finalVideoBlobData;
    }
  }
  if (store === 'workflows' && ossStorage) return Promise.all(rows.map(row => hydrateWorkflowMedia(row))) as Promise<T[]>;
  return rows as unknown as T[];
}
// Vue refs proxy nested records. IndexedDB structured clone rejects proxies and
// preserve Blob identity would be lost by JSON.stringify, so copy objects into
// plain data while passing binary values through untouched.
function plainValue<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value;
  if (Array.isArray(value)) return value.map(item => plainValue(item)) as unknown as T;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) result[key] = plainValue(item);
  return result as T;
}

export function put(store: 'conversations' | 'assets' | 'workflows', value: Conversation | Asset | WorkflowRecord, owner = accountId) {
  const snapshot = scrubRecordPrivacy(plainValue({ ...value }));
  return enqueue(owner ? `${store}:${value.id}` : `local:${store}`, () => writeRecord(store, snapshot, owner));
}
async function writeRecord(store: 'conversations' | 'assets' | 'workflows', value: Conversation | Asset | WorkflowRecord, owner: string | null) {
  purgeLegacySettings();
  value = scrubRecordPrivacy(value);
  if (owner) {
    // Bind the queued snapshot and its media to the account that started the write.
    const result = await cloudRequest(store, { method: 'PUT', body: await recordBody(value, owner) }, undefined, owner);
    if (!result?.ok) throw new Error(t('云端保存失败。'));
    return;
  }
  // Keep a recoverable local snapshot first. Upload failures must never destroy
  // a generated Blob; callers can retry or import it on the next login.
  const original = value;
  const database = await db();
  if (database) await database.put(store, original);
  if (ossStorage) {
    try { value = await persistRecordMedia(value, null); }
    catch (error) {
      if (!database) await writeLocalFallback(store, original);
      throw error;
    }
  }
  if (database) { await database.put(store, value); return; }
  await writeLocalFallback(store, value);
}
/** Canvas videos stay as handles. Without object storage there is nowhere to upload a Blob, so refuse the save instead of dropping the file or base64-encoding it. */
function stripFilmNodes(item: Record<string, unknown>) {
  if (!Array.isArray(item.nodes)) return;
  item.nodes = item.nodes.map(node => {
    if (!node || typeof node !== 'object') return node;
    const copy = { ...(node as Record<string, unknown>) };
    const url = typeof copy.mediaUrl === 'string' ? copy.mediaUrl : '';
    if (copy.mediaBlob instanceof Blob || url.startsWith('blob:')) {
      throw new Error(t('画布媒体还在浏览器里，当前没有对象存储，无法保存。'));
    }
    delete copy.mediaBlob;
    return copy;
  });
}
async function writeLocalFallback(store: 'conversations' | 'assets' | 'workflows', value: Conversation | Asset | WorkflowRecord) {
  const rows = await localRecords(store);
  const item = { ...value } as LocalRecord & Record<string, unknown>;
  if ('blob' in value && value.blob) { item.blobData = await encodeBlob(value.blob); delete item.blob; }
  if ('images' in value && Array.isArray(value.images)) item.images = await encodeImageList(value.images);
  // Handle workflow blobs in localStorage
  if ('shots' in value && Array.isArray(value.shots)) {
    item.shots = await Promise.all(value.shots.map(async (shot: any) => {
      const shotCopy = { ...shot };
      if (shot.keyframeBlob) {
        shotCopy.keyframeBlobData = await encodeBlob(shot.keyframeBlob);
        delete shotCopy.keyframeBlob;
      }
      if (shot.videoBlob) {
        shotCopy.videoBlobData = await encodeBlob(shot.videoBlob);
        delete shotCopy.videoBlob;
      }
      return shotCopy;
    }));
  }
  if ('musicBlob' in value && value.musicBlob) {
    item.musicBlobData = await encodeBlob(value.musicBlob);
    delete item.musicBlob;
  }
  if ('finalVideoBlob' in value && value.finalVideoBlob) {
    item.finalVideoBlobData = await encodeBlob(value.finalVideoBlob);
    delete item.finalVideoBlob;
  }
  stripFilmNodes(item);
  const index = rows.findIndex((row: { id: string }) => row.id === value.id);
  if (index < 0) rows.push(item); else rows[index] = item;
  localStorage.setItem(`olai.${store}`, JSON.stringify(rows));
}
export function remove(store: 'conversations' | 'assets' | 'workflows', id: string) {
  return enqueue(accountId ? `${store}:${id}` : `local:${store}`, () => deleteRecord(store, id));
}
async function deleteRecord(store: 'conversations' | 'assets' | 'workflows', id: string) {
  if (accountId) { await cloudRequest(store, { method: 'DELETE' }, id); return; }
  const database = await db();
  if (database) { await database.delete(store, id); return; }
  const rows = await localRecords(store);
  localStorage.setItem(`olai.${store}`, JSON.stringify(rows.filter((row: { id: string }) => row.id !== id)));
}
function safeSettings(value: unknown): Settings {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    temperature: typeof source.temperature === 'number' && Number.isFinite(source.temperature) && source.temperature >= 0 && source.temperature <= 2 ? source.temperature : DEFAULT_SETTINGS.temperature,
    imageEngineMode: ['auto', 'native', 'upstream', 'interactions'].includes(source.imageEngineMode as string) ? source.imageEngineMode as Settings['imageEngineMode'] : DEFAULT_SETTINGS.imageEngineMode,
  };
}
function purgeLegacySettings() {
  if (typeof window === 'undefined') return;
  // Access can throw in restricted browser contexts; clear each storage independently.
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = globalThis[name];
      for (const key of ['olai.key', 'studio.key', 'studio.settings']) storage?.removeItem(key);
      if (name === 'sessionStorage') storage?.removeItem('olai.settings');
    } catch { /* Storage may be disabled. Never print legacy configuration. */ }
  }
}
export function loadSettings(): Settings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS };
  let value: unknown;
  try { value = JSON.parse(localStorage.getItem('olai.settings') || localStorage.getItem('studio.settings') || '{}'); }
  catch { /* Corrupt or inaccessible settings fall back to public defaults. */ }
  const settings = safeSettings(value);
  purgeLegacySettings();
  try { localStorage.setItem('olai.settings', JSON.stringify(settings)); } catch { /* Optional local preferences. */ }
  return settings;
}
export function saveSettings(settings: Settings) {
  if (typeof window === 'undefined') return;
  purgeLegacySettings();
  try { localStorage.setItem('olai.settings', JSON.stringify(safeSettings(settings))); } catch { /* Optional local preferences. */ }
}
