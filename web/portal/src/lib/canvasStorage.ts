import type { IDBPDatabase } from 'idb';
import { mediaIdOK, readProject, type CanvasProject } from './canvas';
import { blobFromDataURL, isStoredMedia, uploadMedia } from './mediaStorage';
import { t } from './i18n';

type Owner = string | null;
interface Dependencies {
  db(): Promise<IDBPDatabase | null>;
  enqueue(key: string, write: () => Promise<void>): Promise<void>;
  cloudRequest(store: string, init: RequestInit, id: string | undefined, user: string, importing?: boolean): Promise<any>;
  usesOSS(): boolean;
  encodeBlob(blob: Blob): Promise<string>;
}
const prefix = 'olai.canvas.project.';
const keyFor = (user: Owner, id: string) => `canvas:${user ? `user:${user}` : 'guest'}:${id}`;
const unreadable = () => new Error(t('无法读取画布，原始记录已保留。'));
const mediaError = () => new Error(t('无法读取图片，请在原设备打开或重新上传。'));

export function projectBody(value: CanvasProject): string {
  if (!readProject(value)) throw unreadable();
  const body = JSON.stringify(value);
  if (new Blob([body]).size > 2 * 1024 * 1024) throw new Error(t('单个画布不能超过 2 MiB。'));
  return body;
}
export function storedId(url: string): string {
  const id = url.slice(url.lastIndexOf('/') + 1).toLowerCase();
  if (!isStoredMedia(url) || !mediaIdOK(id)) throw mediaError();
  return id;
}
export function checkImage(blob: Blob) {
  if (!blob.size || !/^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(blob.type)) throw new Error(t('请选择有效的商品图片。'));
  return blob;
}
// A duplicate import may be a retry after a lost response. JSON object key order
// changes on the server, so compare values, not the serialized key order.
function canonical(project: CanvasProject) {
  return JSON.stringify(project, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

export function canvasRepository({ db, enqueue, cloudRequest, usesOSS, encodeBlob }: Dependencies) {
  async function localProjects() {
    const conn = await db();
    const rows = conn ? await conn.getAll('canvases') : [];
    // An unavailable IDB is not an empty project list. Never silently replace
    // a known IDB project with a fallback copy in a second tab.
    if (!conn && localStorage.getItem('olai.canvas.hasIndexedProjects')) throw unreadable();
    if (conn && rows.some(row => !row?.linkedAccountId && !String(row?.id).startsWith('preview:'))) {
      localStorage.setItem('olai.canvas.hasIndexedProjects', '1');
    }
    const linked = new Set<string>();
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      const fallback = JSON.parse(localStorage.getItem(key)!);
      if (fallback?.linkedAccountId) linked.add(id);
      else if (!rows.some(r => r.id === id)) rows.push(fallback);
    }
    return rows.filter(row => !row?.linkedAccountId && !linked.has(row?.id) && !String(row?.id).startsWith('preview:'));
  }
  async function list(user: Owner): Promise<CanvasProject[]> {
    const rows = user ? (await cloudRequest('canvases', {}, undefined, user))?.records : await localProjects();
    if (!Array.isArray(rows)) throw unreadable();
    return rows.map(row => {
      const project = readProject(row);
      if (!project) throw unreadable();
      return project;
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  // A stale guest tab must not replace or delete a linked backup, including
  // one written to localStorage while the IndexedDB connection was blocked.
  async function changeLocal(id: string, body?: string) {
    const conn = await db();
    if (!conn && localStorage.getItem('olai.canvas.hasIndexedProjects')) throw unreadable();
    const tx = conn?.transaction('canvases', 'readwrite');
    const current = await tx?.store.get(id);
    const key = prefix + id;
    const fallback = localStorage.getItem(key);
    if (current?.linkedAccountId || JSON.parse(fallback || 'null')?.linkedAccountId) {
      throw new Error(t('该画布已经导入账号，请重新加载。'));
    }
    if (tx) {
      if (body) {
        localStorage.setItem('olai.canvas.hasIndexedProjects', '1');
        await tx.store.put(JSON.parse(body));
      } else await tx.store.delete(id);
      await tx.done;
    } else if (body) {
      localStorage.setItem(key, body);
      return;
    }
    if (fallback && localStorage.getItem(key) === fallback) localStorage.removeItem(key);
  }
  async function save(value: CanvasProject, user: Owner) {
    const body = projectBody(value);
    const id = value.id;
    return enqueue(keyFor(user, id), async () => {
      if (user) {
        const result = await cloudRequest('canvases', { method: 'PUT', body }, undefined, user);
        if (!result?.ok) throw new Error(t('云端保存失败。'));
        return;
      }
      await changeLocal(id, body);
    });
  }
  function remove(id: string, user: Owner) {
    return enqueue(keyFor(user, id), async () => {
      if (user) {
        const result = await cloudRequest('canvases', { method: 'DELETE' }, id, user);
        if (!result?.ok) throw new Error(t('删除失败'));
      } else {
        await changeLocal(id);
      }
      // Copies, other projects and undo history may all share the same media.
    });
  }
  async function putLocal(id: string, blob: Blob, user: Owner) {
    const conn = await db();
    const key = keyFor(user, id);
    if (conn) await conn.put('canvasMedia', blob, key);
    else localStorage.setItem(key, await encodeBlob(blob));
  }
  async function storeMedia(blob: Blob, uuid: string, user: Owner, allowLocalRecovery = false) {
    checkImage(blob);
    if (!mediaIdOK(uuid) || uuid.startsWith('local_')) throw mediaError();
    if (usesOSS()) {
      try { return storedId(await uploadMedia(blob, uuid, user)); }
      catch (error) {
        // A generated image may already have incurred a charge. Preserve it
        // locally so a failed upload can be retried without regenerating it.
        if (!allowLocalRecovery) throw error;
      }
    }
    const id = `local_${uuid}`;
    await putLocal(id, blob, user);
    return id;
  }
  async function readMedia(id: string, user: Owner): Promise<Blob> {
    if (!mediaIdOK(id)) throw mediaError();
    if (id.startsWith('local_')) {
      const key = keyFor(user, id);
      const blob = await (await db())?.get('canvasMedia', key);
      if (blob instanceof Blob) return checkImage(blob);
      const data = localStorage.getItem(key);
      if (data) return checkImage(blobFromDataURL(data));
      throw mediaError();
    }
    const response = await fetch(`/api/media/${id}`, { credentials: 'same-origin', signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw mediaError();
    return checkImage(await response.blob());
  }
  async function link(project: CanvasProject, user: string) {
    const conn = await db();
    const tx = conn?.transaction('canvases', 'readwrite');
    const row = await tx?.store.get(project.id);
    const key = prefix + project.id;
    const current = row ?? JSON.parse(localStorage.getItem(key) || 'null');
    if (JSON.stringify(current) !== JSON.stringify(project)) throw new Error(t('本机画布已更改，未标记为已同步。'));
    const backup = { ...project, linkedAccountId: user };
    if (row && tx) { await tx.store.put(backup); await tx.done; }
    else localStorage.setItem(key, JSON.stringify(backup));
  }
  async function importGuest(user: string, synced: string[], failures: string[]) {
    const transferred = new Map<string, string>();
    let deviceOnly = false;
    for (const row of await localProjects()) {
      try {
        const original = readProject(row);
        if (!original) throw unreadable();
        const copy: CanvasProject = JSON.parse(projectBody(original));
        for (const { data } of copy.nodes) {
          for (const field of ['mediaId', 'referenceId'] as const) {
            const id = data[field];
            if (!id?.startsWith('local_')) continue;
            if (!transferred.has(id)) {
              const blob = await readMedia(id, null);
              transferred.set(id, await storeMedia(blob, id.slice(6), user));
            }
            data[field] = transferred.get(id)!;
            if (data[field].startsWith('local_')) deviceOnly = true;
          }
        }
        const result = await cloudRequest('canvases', { method: 'PUT', body: projectBody(copy) }, undefined, user, true);
        if (!result?.ok) throw new Error(t('云端保存失败。'));
        if (result.existing) {
          const saved = (await list(user)).find(p => p.id === copy.id);
          if (!saved || canonical(copy) !== canonical(saved)) throw new Error(t('云端存在不同版本，未覆盖任何一方。'));
        }
        await link(original, user);
        synced.push(original.id);
      } catch (error) {
        failures.push(t('画布「{title}」同步失败：{detail}', { title: row?.title || '', detail: error instanceof Error ? error.message : t('请重试。') }));
      }
    }
    return deviceOnly;
  }
  return { list, save, remove, storeMedia, readMedia, importGuest };
}
