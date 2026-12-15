import type { IDBPDatabase } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newNode, type CanvasProject } from '../canvas';
import { canvasRepository, storedId } from '../canvasStorage';

vi.mock('../i18n', () => ({
  t: (key: string, vars: Record<string, string> = {}) => key.replace(/\{(\w+)\}/g, (_, name) => vars[name]),
}));

const uuid = '12345678-1234-1234-1234-123456789abc';
const other = '23456789-1234-1234-1234-123456789abc';
const remote = 'abcdef12-1234-1234-1234-123456789abc';
const local = `local_${uuid}`;
const image = (text: string) => new Blob([text], { type: 'image/png' });
const projectKey = (id: string) => `olai.canvas.project.${id}`;
const request = vi.fn<typeof fetch>();

function project(id: string, mediaId?: string, referenceId?: string): CanvasProject {
  const product = newNode('sku', 'product', { x: 0, y: 0 });
  const result = newNode('output', 'result', { x: 840, y: 0 });
  if (mediaId) product.data.mediaId = mediaId;
  if (referenceId) result.data.referenceId = referenceId;
  return {
    id, title: `画布 ${id}`, version: 1, createdAt: 1, updatedAt: 2, stacked: false,
    viewport: { x: 0, y: 0, zoom: 1 }, nodes: [product, result], edges: [],
  };
}

// Project discovery enumerates storage keys, not just getItem() calls.
class LocalStorage {
  [key: string]: unknown;
  getItem(key: string) { return this[key] ?? null; }
  setItem(key: string, value: string) { this[key] = value; }
  removeItem(key: string) { delete this[key]; }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new LocalStorage());
  vi.stubGlobal('fetch', request.mockReset());
});
afterEach(() => { vi.unstubAllGlobals(); });

type Dependencies = Parameters<typeof canvasRepository>[0];
function setup(oss = false) {
  const rows = new Map<string, unknown>();
  const stores = { canvases: rows, canvasMedia: new Map<string, Blob>() };
  // Match IDB's detached reads: a later write must not mutate an in-flight import.
  const getAll = vi.fn(async (store: keyof typeof stores) => structuredClone([...stores[store].values()]));
  const connection = {
    getAll,
    transaction: (store: 'canvases') => ({
      store: {
        get: async (id: string) => structuredClone(stores[store].get(id)),
        put: async (row: CanvasProject) => { stores[store].set(row.id, structuredClone(row)); },
        delete: async (id: string) => { stores[store].delete(id); },
      },
      done: Promise.resolve(),
    }),
    delete: async (store: keyof typeof stores, id: string) => { stores[store].delete(id); },
    get: async (store: keyof typeof stores, key: string) => structuredClone(stores[store].get(key)),
    put: async (store: 'canvasMedia', blob: Blob, key: string) => { stores[store].set(key, blob); },
  };
  const db = vi.fn<Dependencies['db']>().mockResolvedValue(connection as unknown as IDBPDatabase);
  const enqueue = vi.fn<Dependencies['enqueue']>((_, write) => Promise.resolve().then(write));
  const cloud = vi.fn<Dependencies['cloudRequest']>().mockResolvedValue({ ok: true });
  const encodeBlob = vi.fn(async (blob: Blob) => `data:${blob.type};base64,${btoa(await blob.text())}`);
  const usesOSS = vi.fn(() => oss);
  const repo = canvasRepository({ db, enqueue, cloudRequest: cloud, usesOSS, encodeBlob });
  async function importGuest() {
    const synced: string[] = [], failures: string[] = [];
    const deviceOnly = await repo.importGuest('alice', synced, failures);
    return { synced, failures, deviceOnly };
  }
  return { repo, rows, db, getAll, cloud, enqueue, encodeBlob, usesOSS, importGuest };
}

describe('canvas repository', () => {
  it('captures a detached snapshot before queuing writes, scoped by project and owner', async () => {
    const { repo, rows, cloud, enqueue } = setup();
    const draft = project('spring', local, remote);
    const original = structuredClone(draft);
    const pending = [repo.save(draft, null), repo.save(draft, 'alice')];
    draft.id = 'other';
    draft.nodes[0].position.x = 123;
    draft.nodes[1].data.referenceId = local;
    draft.viewport.zoom = 2;
    await Promise.all(pending);
    expect(rows.get('spring')).toEqual(original);
    expect(cloud).toHaveBeenCalledWith('canvases', { method: 'PUT', body: JSON.stringify(original) }, undefined, 'alice');
    await repo.remove('spring', 'alice');
    expect(cloud).toHaveBeenLastCalledWith('canvases', { method: 'DELETE' }, 'spring', 'alice');
    expect(await repo.list(null)).toEqual([original]);
    await repo.remove('spring', null);
    expect(await repo.list(null)).toEqual([]);
    expect(enqueue.mock.calls.map(([key]) => key)).toEqual([
      'canvas:guest:spring', 'canvas:user:alice:spring', 'canvas:user:alice:spring', 'canvas:guest:spring',
    ]);
  });

  it('merges fallback projects, preferring IDB and excluding old previews and linked backups', async () => {
    const { repo, rows, db, cloud } = setup();
    const old = project('old');
    const recent = { ...project('recent'), updatedAt: 5 };
    db.mockResolvedValueOnce(null);
    await repo.save(recent, null);
    rows.set(old.id, old);
    rows.set('preview:guest', { id: 'preview:guest', draft: {} });
    rows.set('imported', { ...project('imported'), linkedAccountId: 'bob' });
    localStorage.setItem(projectKey(old.id), JSON.stringify({ ...old, title: 'stale' }));
    localStorage.setItem(projectKey('preview:user:bob'), JSON.stringify({ id: 'preview:user:bob' }));
    localStorage.setItem(projectKey('linked'), JSON.stringify({ ...project('linked'), linkedAccountId: 'alice' }));
    expect(await repo.list(null)).toEqual([recent, old]);
    await repo.save(recent, null);
    expect(localStorage.getItem(projectKey('recent'))).toBeNull();
    await repo.remove(old.id, null);
    expect(await repo.list(null)).toEqual([recent]);
    expect(cloud).not.toHaveBeenCalled();
  });

  it('does not interpret a temporarily unavailable IndexedDB as a new guest workspace', async () => {
    const { repo, db, rows } = setup();
    const original = project('known');
    await repo.save(original, null);
    db.mockResolvedValue(null);
    await expect(repo.list(null)).rejects.toThrow();
    await expect(repo.save({ ...original, title: 'stale' }, null)).rejects.toThrow();
    await expect(repo.remove(original.id, null)).rejects.toThrow();
    expect(rows.get(original.id)).toEqual(original);
    expect(localStorage.getItem(projectKey(original.id))).toBeNull();
  });

  it('prevents stale guest saves and deletes across both backup stores', async () => {
    const { repo, rows } = setup();
    const item = project('linked');
    const linked = { ...item, linkedAccountId: 'alice' };
    localStorage.setItem(projectKey(item.id), JSON.stringify(linked));
    await expect(repo.save(item, null)).rejects.toThrow();
    await expect(repo.remove(item.id, null)).rejects.toThrow();
    expect(localStorage.getItem(projectKey(item.id))).toBe(JSON.stringify(linked));
    localStorage.removeItem(projectKey(item.id));
    rows.set(item.id, linked);
    await expect(repo.remove(item.id, null)).rejects.toThrow();
    expect(rows.get(item.id)).toEqual(linked);
  });

  it('reads only the requested account, sorts newest first and rejects unsuccessful writes', async () => {
    const { repo, db, cloud } = setup();
    const a = project('a'), b = { ...project('b'), updatedAt: 3 };
    cloud.mockResolvedValueOnce({ records: [a, b] }).mockResolvedValue({ ok: false });
    expect(await repo.list('bob')).toEqual([b, a]);
    expect(cloud).toHaveBeenCalledWith('canvases', {}, undefined, 'bob');
    await expect(repo.save(a, 'bob')).rejects.toThrow();
    await expect(repo.remove('a', 'bob')).rejects.toThrow();
    expect(db).not.toHaveBeenCalled();
  });

  it('refuses malformed and oversized UTF-8 projects before queuing any write', async () => {
    const { repo, enqueue } = setup();
    await expect(repo.save({ ...project('bad'), title: ' ' }, null)).rejects.toThrow();
    const large = project('large');
    large.nodes = Array.from({ length: 180 }, (_, i) => {
      const node = newNode(`n${i}`, 'prompt', { x: 0, y: i });
      node.data.prompt = '字'.repeat(4000);
      return node;
    });
    expect(JSON.stringify(large).length).toBeLessThan(2 * 1024 * 1024);
    await expect(repo.save(large, 'alice')).rejects.toThrow('2 MiB');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('surfaces failed reads and corrupt records instead of returning an empty or partial list', async () => {
    const { repo, rows, getAll, cloud, enqueue } = setup();
    rows.set('a', project('a'));
    getAll.mockRejectedValueOnce(new Error('read failed'));
    await expect(repo.list(null)).rejects.toThrow('read failed');
    localStorage.setItem(projectKey('b'), '{');
    await expect(repo.list(null)).rejects.toThrow();
    expect(localStorage.getItem(projectKey('b'))).toBe('{');
    localStorage.removeItem(projectKey('b'));
    rows.set('bad', { id: 'bad' });
    await expect(repo.list(null)).rejects.toThrow();
    cloud.mockResolvedValueOnce({}).mockResolvedValueOnce({ records: [project('a'), null] });
    await expect(repo.list('alice')).rejects.toThrow();
    await expect(repo.list('alice')).rejects.toThrow();
    expect(rows.get('bad')).toEqual({ id: 'bad' });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('canvas media', () => {
  it('isolates identical local handles by owner and keeps shared bytes after project deletion', async () => {
    const { repo, encodeBlob } = setup();
    expect(await repo.storeMedia(image('guest'), uuid, null)).toBe(local);
    expect(await repo.storeMedia(image('alice'), uuid, 'alice')).toBe(local);
    await repo.save(project('one', local), null);
    await repo.remove('one', null);
    expect(await (await repo.readMedia(local, null)).text()).toBe('guest');
    expect(await (await repo.readMedia(local, 'alice')).text()).toBe('alice');
    await expect(repo.readMedia(local, 'bob')).rejects.toThrow();
    expect(encodeBlob).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps a generated image locally after an upload failure, but never reports a failed guest import as uploaded', async () => {
    const { repo } = setup(true);
    request.mockRejectedValue(new Error('unavailable'));
    const id = await repo.storeMedia(image('result'), uuid, 'alice', true);
    expect(id).toBe(local);
    expect(await (await repo.readMedia(id, 'alice')).text()).toBe('result');
    await expect(repo.storeMedia(image('guest'), other, 'alice')).rejects.toThrow();
  });

  it('decodes fallback images even after IDB recovers, without fetching data URLs', async () => {
    const { repo, db, encodeBlob } = setup();
    db.mockResolvedValueOnce(null);
    await repo.storeMedia(image('fallback'), uuid, 'alice');
    expect(encodeBlob).toHaveBeenCalledTimes(1);
    expect(await (await repo.readMedia(local, 'alice')).text()).toBe('fallback');
    await expect(repo.readMedia(local, null)).rejects.toThrow();
    localStorage.setItem(`canvas:user:alice:${local}`, 'data:text/plain,not-an-image');
    await expect(repo.readMedia(local, 'alice')).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects invalid bytes and handles before upload and validates same-origin media responses', async () => {
    const { repo } = setup(true);
    for (const blob of [image(''), new Blob(['text'], { type: 'text/plain' })]) {
      await expect(repo.storeMedia(blob, uuid, null)).rejects.toThrow();
    }
    await expect(repo.storeMedia(image('a'), local, 'alice')).rejects.toThrow();
    await expect(repo.readMedia(`/api/media/${uuid}`, null)).rejects.toThrow();
    expect(() => storedId(`/api/media/${uuid}?signed=1`)).toThrow();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(new Response(image('cloud')))
      .mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(new Response('not an image'));
    expect(await (await repo.readMedia(remote, 'alice')).text()).toBe('cloud');
    expect(request).toHaveBeenCalledWith(`/api/media/${remote}`, expect.objectContaining({ credentials: 'same-origin' }));
    await expect(repo.readMedia(remote, 'alice')).rejects.toThrow();
    await expect(repo.readMedia(remote, 'alice')).rejects.toThrow();
  });
});

describe('guest canvas import', () => {
  it('uploads each shared image once across projects and retry references, preserving the original backups', async () => {
    const { repo, rows, cloud, usesOSS, importGuest } = setup();
    const a = project('a', local, `local_${other}`);
    const b = project('b', remote, local);
    b.nodes[1].data.mediaId = `local_${other}`;
    rows.set(a.id, a);
    rows.set(b.id, b);
    rows.set('preview:guest', { id: 'preview:guest' });
    rows.set('linked', { ...project('linked'), linkedAccountId: 'bob' });
    await repo.storeMedia(image('original'), uuid, null);
    await repo.storeMedia(image('reference'), other, null);
    usesOSS.mockReturnValue(true);
    request.mockImplementation(async (_, init) => {
      const source = new Headers(init?.headers).get('X-Olai-Attachment-Id');
      return Response.json({ url: `/api/media/${source === uuid ? other : uuid}` });
    });
    expect(await importGuest()).toEqual({ deviceOnly: false, synced: ['a', 'b'], failures: [] });
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, init] of request.mock.calls) {
      expect(url).toBe('/api/media');
      expect(init).toMatchObject({ method: 'POST', headers: { 'X-Olai-User': 'alice' } });
    }
    const imported = [project('a', other, uuid), project('b', remote, other)];
    imported[1].nodes[1].data.mediaId = uuid;
    expect(cloud.mock.calls).toEqual(imported.map(value => ['canvases', { method: 'PUT', body: JSON.stringify(value) }, undefined, 'alice', true]));
    expect(rows.get('a')).toEqual({ ...a, linkedAccountId: 'alice' });
    expect(rows.get('b')).toEqual({ ...b, linkedAccountId: 'alice' });
    expect(await (await repo.readMedia(local, null)).text()).toBe('original');
    await expect(repo.save(a, null)).rejects.toThrow();
    expect(await repo.list(null)).toEqual([]);
    expect(await importGuest()).toEqual({ deviceOnly: false, synced: [], failures: [] });
    expect(cloud).toHaveBeenCalledTimes(2);
  });

  it('copies device-only media into the account namespace and protects the fallback backup', async () => {
    const { repo, db, cloud, importGuest } = setup();
    db.mockResolvedValue(null);
    const draft = project('a', local, local);
    await repo.storeMedia(image('guest'), uuid, null);
    await repo.save(draft, null);
    expect(await importGuest()).toEqual({ deviceOnly: true, synced: ['a'], failures: [] });
    expect(JSON.parse(String(cloud.mock.calls[0][1].body))).toEqual(draft);
    expect(await (await repo.readMedia(local, 'alice')).text()).toBe('guest');
    expect(await (await repo.readMedia(local, null)).text()).toBe('guest');
    await expect(repo.readMedia(local, 'bob')).rejects.toThrow();
    await expect(repo.save(draft, null)).rejects.toThrow();
    expect(JSON.parse(localStorage.getItem(projectKey('a'))!)).toEqual({ ...draft, linkedAccountId: 'alice' });
    expect(await repo.list(null)).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it('accepts a lost-response retry with reordered JSON keys but never links a conflicting or missing version', async () => {
    const { repo, rows, cloud, importGuest } = setup();
    const same = project('same'), conflict = project('conflict'), missing = project('missing');
    for (const value of [same, conflict, missing]) await repo.save(value, null);
    const records = [{ ...same, viewport: { zoom: 1, y: 0, x: 0 } }, { ...conflict, nodes: [...conflict.nodes].reverse() }];
    cloud.mockImplementation(async (_, init) => init.method === 'PUT' ? { ok: true, existing: true } : { records });
    const { synced, failures } = await importGuest();
    expect(synced).toEqual(['same']);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toContain(conflict.title);
    expect(failures[1]).toContain(missing.title);
    expect(rows.get('same')).toEqual({ ...same, linkedAccountId: 'alice' });
    expect(await repo.list(null)).toEqual([conflict, missing]);
    expect(cloud.mock.calls.filter(([, init]) => init.method === 'PUT').every(call => call[4] === true)).toBe(true);
  });

  it.each(['indexeddb', 'localStorage'])('does not mark a concurrent %s edit as synced', async backend => {
    const { repo, db, cloud, importGuest } = setup();
    if (backend === 'localStorage') db.mockResolvedValue(null);
    const draft = project('a');
    const changed = { ...draft, title: '新修改' };
    await repo.save(draft, null);
    cloud.mockImplementationOnce(async () => { await repo.save(changed, null); return { ok: true }; });
    const { synced, failures } = await importGuest();
    expect(synced).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(draft.title);
    expect(await repo.list(null)).toEqual([changed]);
  });

  it('keeps unreadable and failed projects for retry while importing independent projects', async () => {
    const { repo, rows, cloud, importGuest } = setup();
    const missing = project('missing', undefined, local), failed = project('failed'), good = project('good');
    for (const value of [missing, failed, good]) await repo.save(value, null);
    cloud.mockResolvedValueOnce({ ok: false });
    const { synced, failures } = await importGuest();
    expect(synced).toEqual(['good']);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toContain(missing.title);
    expect(failures[1]).toContain(failed.title);
    expect(cloud).toHaveBeenCalledTimes(2);
    expect(rows.get('good')).toEqual({ ...good, linkedAccountId: 'alice' });
    expect(await repo.list(null)).toEqual([missing, failed]);
  });
});
