import { describe, expect, it } from 'vitest';
import {
  canConnect, inLayout, kinds, layoutOf, MAX_EDGES, MAX_NODES, newNode, readProject, snapshotGraph, vacantPosition,
  type CanvasEdge, type CanvasProject,
} from '../canvas';

const image = '12345678-1234-1234-1234-123456789abc';
const reference = `local_${image}`;

function desktop(): CanvasProject {
  const product = newNode('sku-1', 'product', { x: 31, y: 11 });
  product.data = { title: '商品', mediaId: reference, favorite: true, hidden: false };
  const prompt = newNode('text-2', 'prompt', { x: 0, y: 360 });
  prompt.data.prompt = '日光下的手镯';
  prompt.data.brief!.product = '手镯';
  prompt.data.copies = [1, 2, 3].map(i => ({ title: `标题 ${i}`, body: '正文', tags: ['#春日'], cta: '查看', imagePrompt: `场景 ${i}` }));
  const generate = newNode('job-3', 'generate', { x: 420, y: 98 });
  generate.data.status = 'running';
  generate.data.taskId = 'task_1';
  const result = newNode('out-4', 'result', { x: 840, y: 0 });
  result.data = {
    mediaId: image, referenceId: reference, assetId: 'asset_1', taskId: 'task_1', status: 'success',
    prompt: prompt.data.prompt, params: { ...generate.data.params! }, favorite: false, hidden: true,
  };
  const output = newNode('zip-5', 'export', { x: 1260, y: 0 });
  output.data.title = '选中图片';
  return {
    id: 'spring', title: '春季', version: 1, createdAt: 100, updatedAt: 101, stacked: false,
    viewport: { x: 263, y: 139, zoom: 0.93 }, canvasWidth: 1208,
    nodes: [product, prompt, generate, result, output], edges: [
      { id: 'e1', source: product.id, target: generate.id, targetHandle: 'product' },
      { id: 'e2', source: prompt.id, target: generate.id, targetHandle: 'prompt' },
      { id: 'e3', source: generate.id, target: result.id, targetHandle: 'generate' },
      { id: 'e4', source: result.id, target: output.id, targetHandle: 'result' },
    ],
  };
}

describe('canvas nodes and connections', () => {
  it('creates independent defaults for all five kinds with caller-supplied IDs and locale', () => {
    const position = { x: 13, y: -17 };
    const nodes = kinds.map((kind, i) => newNode(`node_${i}`, kind, position, 'en'));
    expect(nodes.map(n => n.type)).toEqual(['product', 'prompt', 'generate', 'result', 'export']);
    expect(nodes.map(n => n.data)).toEqual([
      {}, { prompt: '', brief: { product: '', sellingPoints: '', audience: '', platform: 'generic', tone: '', locale: 'en' } },
      { params: { count: 1, aspectRatio: '1:1', size: '1K' } }, {}, {},
    ]);
    nodes[1].data.brief!.product = 'tea';
    nodes[2].data.params!.count = 4;
    expect(newNode('another', 'prompt', position)).toMatchObject({ id: 'another', position, data: { brief: { locale: 'zh-CN', product: '' } } });
    expect(newNode('job', 'generate', position).data.params?.count).toBe(1);
    expect(readProject({ ...desktop(), nodes, edges: [] })?.nodes).toEqual(nodes);
  });

  it('allows only the four forward paths, with a matching typed target handle', () => {
    const { nodes, edges } = desktop();
    for (const from of nodes) for (const to of nodes) {
      const connection = { source: from.id, target: to.id, targetHandle: from.type };
      const allowed = edges.some(e => e.source === from.id && e.target === to.id);
      expect(canConnect(connection, nodes, [])).toBe(allowed);
    }
    for (const change of [{ sourceHandle: 'out' }, { targetHandle: 'prompt' }, { source: 'missing' }, { target: 'missing' }]) {
      expect(canConnect({ ...edges[0], ...change }, nodes, [])).toBe(false);
    }
  });

  it('allows branching and multiple distinct exports, but not duplicate sources or occupied inputs', () => {
    const project = desktop();
    const { nodes, edges } = project;
    const others = nodes.slice(0, 4).map(n => ({ ...n, id: `${n.id}_b` }));
    nodes.push(...others);
    edges.forEach((edge, i) => {
      expect(canConnect(edge, nodes, edges)).toBe(false);
      expect(canConnect({ ...edge, source: others[i].id }, nodes, edges)).toBe(i === 3);
    });
    edges.push({ ...edges[0], id: 'e5', target: others[2].id }, { ...edges[2], id: 'e6', target: others[3].id },
      { ...edges[3], id: 'e7', source: others[3].id });
    expect(readProject(project)).toEqual(project);
    expect(readProject({ ...project, edges: [...edges, { ...edges[3], id: 'duplicate' }] })).toBeNull();
  });

  it('enforces graph limits even for otherwise valid connections', () => {
    const project = desktop();
    const nodes = Array.from({ length: MAX_NODES }, (_, i) => newNode(`n${i}`, i < 20 ? 'result' : 'export', { x: 0, y: i }));
    const edges: CanvasEdge[] = Array.from({ length: MAX_EDGES }, (_, i) => ({
      id: `e${i}`, source: `n${i % 20}`, target: `n${20 + Math.floor(i / 20)}`, targetHandle: 'result',
    }));
    expect(readProject({ ...project, nodes, edges })?.edges).toHaveLength(MAX_EDGES);
    const next = { ...edges[0], id: 'next', target: nodes.at(-1)!.id };
    expect(canConnect(next, nodes, edges.slice(1))).toBe(true);
    expect(canConnect(next, nodes, edges)).toBe(false);
    expect(readProject({ ...project, nodes, edges: [...edges, next] })).toBeNull();
    expect(readProject({ ...project, nodes: [...nodes, project.nodes[0]], edges })).toBeNull();
  });
});

describe('canvas project format', () => {
  it('round-trips the last scene selection only on a generation node', () => {
    const p = desktop();
    p.nodes[2].data.sceneIds = [0, 2, 4];
    const graph = snapshotGraph(p.nodes, p.edges);
    expect(readProject({ ...p, ...graph })?.nodes[2].data.sceneIds).toEqual([0, 2, 4]);
    p.nodes[2].data.sceneIds = [5];
    expect(readProject(p)).toBeNull();
    delete p.nodes[2].data.sceneIds;
    p.nodes[3].data.sceneIds = [1];
    expect(readProject(p)).toBeNull();
  });
  it('keeps only durable fields and detaches nested history from live nodes and edges', () => {
    const project = desktop();
    const nodes = project.nodes.map(node => ({ ...node, selected: true, dimensions: { width: 300, height: 100 },
      data: { ...node.data, transient: 'not saved', onChange: () => {} } }));
    nodes[0].data.prompt = 'wrong kind';
    nodes[4].data.mediaId = image;
    const edges = project.edges.map(edge => ({ ...edge, selected: true, animated: true }));
    const history = snapshotGraph(nodes, edges);
    nodes[0].position.x += 50;
    nodes[1].data.brief!.product = '新商品';
    nodes[1].data.copies![0].tags.push('#新品');
    nodes[2].data.params!.count = 2;
    nodes[3].data.referenceId = image;
    edges[0].target = 'changed';
    edges.pop();
    const original = desktop();
    expect(history).toStrictEqual({ nodes: original.nodes, edges: original.edges });
    expect(readProject({ ...project, ...history })).toEqual(original);
  });

  it('distinguishes deletions from dangling links, ID collisions and malformed edges', () => {
    const project = desktop();
    const { nodes, edges } = project;
    expect(readProject({ ...project, nodes: nodes.slice(1) })).toBeNull();
    expect(readProject({ ...project, nodes: nodes.slice(1), edges: edges.slice(1) })).not.toBeNull();
    expect(readProject({ ...project, nodes: [], edges: [] })?.nodes).toEqual([]);
    expect(readProject({ ...project, nodes: [...nodes, nodes[0]] })).toBeNull();
    for (const patch of [{ id: nodes[0].id }, { id: edges[1].id }, { targetHandle: 'prompt' }, { sourceHandle: null }, { target: nodes[0].id }]) {
      expect(readProject({ ...project, edges: [{ ...edges[0], ...patch }, ...edges.slice(1)] })).toBeNull();
    }
  });

  it('rejects unsupported project, view, layout and node fields without silently dropping them', () => {
    const project = desktop();
    delete project.canvasWidth;
    const { nodes, viewport } = project;
    const alternate = layoutOf(nodes, project);
    expect(readProject({ ...project, alternate })?.viewport).toEqual(viewport);
    for (const patch of [
      { id: 'preview:guest' }, { version: 2 }, { title: '  ' }, { title: '字'.repeat(101) }, { createdAt: 0 },
      { updatedAt: 99 }, { updatedAt: 101.5 }, { updatedAt: 8.64e15 + 1 }, { stacked: 0 }, { linkedAccountId: 'other' },
      { canvasWidth: 0 }, { viewport: { ...viewport, zoom: 0.19 } }, { viewport: { ...viewport, z: 0 } },
      { alternate: { ...alternate, viewport: { ...viewport, zoom: 2.01 } } }, { alternate: { ...alternate, nodes } },
      { alternate: { ...alternate, positions: { bad: { x: NaN, y: 0 } } } },
    ]) expect(readProject({ ...project, ...patch })).toBeNull();
    for (const patch of [{ selected: true }, { type: 'unknown' }, { position: { x: 1e7 + 1, y: 0 } }, { position: { x: 0, y: 0, z: 0 } }]) {
      expect(readProject({ ...project, nodes: [{ ...nodes[0], ...patch }, ...nodes.slice(1)] })).toBeNull();
    }
  });

  it('validates kind-specific data including nested briefs, copies, parameters and retry handles', () => {
    const project = desktop();
    const [product, prompt, generate, result, output] = project.nodes;
    const { brief, copies } = prompt.data;
    const params = generate.data.params;
    const invalid: [typeof product, object[]][] = [
      [product, [{ mediaId: `/api/media/${image}` }, { favorite: 1 }, { hidden: null }, { referenceId: image }]],
      [prompt, [{ prompt: undefined }, { prompt: '字'.repeat(4001) }, { brief: null }, { brief: { ...brief, locale: 'fr' } },
        { brief: { ...brief, extra: '' } }, { copies: copies!.slice(1) }, { copies: [{ ...copies![0], tags: [] }, ...copies!.slice(1)] }]],
      [generate, [{ params: undefined }, { params: { ...params, count: 5 } }, { params: { ...params, size: '8K' } },
        { params: { ...params, seed: 1 } }, { status: 'finished' }, { taskId: 'a/b' }, { error: '字'.repeat(501) }]],
      [result, [{ referenceId: 'local_bad' }, { referenceId: `/api/media/${image}` }, { mediaId: image.toUpperCase() },
        { assetId: '' }, { params: { ...params, aspectRatio: '16:9' } }, { brief }]],
      [output, [{ status: 'idle' }, { mediaId: image }, { title: null }]],
    ];
    for (const [node, patches] of invalid) for (const patch of patches) {
      const data = { ...node.data, ...patch };
      expect(readProject({ ...project, nodes: [{ ...node, data }], edges: [] }), `${node.type}: ${Object.keys(patch)}`).toBeNull();
    }
    result.data = { referenceId: image, prompt: '𠮷'.repeat(4000), status: 'failed', error: '重试' };
    expect(readProject(project)).toEqual(project);
  });
});

describe('canvas layouts', () => {
  it('restores desktop positions, not stale content, after adding and deleting nodes on a phone', () => {
    const original = desktop();
    const alternate = layoutOf(original.nodes, original);
    const phone = inLayout(snapshotGraph(original.nodes, original.edges), true);
    expect(phone.nodes.map(n => n.position)).toEqual([0, 332, 716, 1160, 1592].map(y => ({ x: 0, y })));
    phone.nodes[0].position = { x: 7, y: 3 };
    phone.nodes[1].data.prompt = '晨光和竹影';
    phone.nodes[2].data.params!.count = 2;
    phone.nodes.pop();
    phone.edges.pop();
    phone.nodes.unshift(newNode('new-result', 'result', { x: 0, y: 1600 }));
    const saved = { ...original, ...phone, stacked: true, viewport: { x: 70, y: 38, zoom: 0.82 }, canvasWidth: 375, alternate };
    original.viewport.x = 0;
    original.nodes[0].position.x = 0;
    const loaded = readProject(JSON.parse(JSON.stringify(saved)))!;
    expect(loaded.alternate).toEqual(layoutOf(desktop().nodes, desktop()));
    const restored = inLayout(loaded, false, loaded.alternate);
    expect(restored.nodes.map(n => n.id)).toEqual(phone.nodes.map(n => n.id));
    expect(restored.nodes.slice(1).map(n => n.position)).toEqual(desktop().nodes.slice(0, 4).map(n => n.position));
    expect(restored.nodes[0].position).toEqual({ x: 840, y: 432 });
    expect(restored.nodes[2].data.prompt).toBe('晨光和竹影');
    expect(restored.nodes[3].data.params!.count).toBe(2);
    expect(restored.edges).toEqual(phone.edges);
    expect(loaded.nodes[1].position).toEqual({ x: 7, y: 3 });
  });

  it('uses open gaps despite shuffled nodes and ignores neighboring columns', () => {
    const nodes = [newNode('later', 'result', { x: 840, y: 864 }), newNode('next', 'export', { x: 1260, y: 600 }),
      newNode('first', 'result', { x: 820, y: 0 })];
    expect(vacantPosition(nodes, 'result', false)).toEqual({ x: 840, y: 432 });
    expect(vacantPosition(nodes, 'generate', false)).toEqual({ x: 420, y: 98 });
    expect(nodes[0].id).toBe('later');
  });
});
