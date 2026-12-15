import type { Connection, Edge, Node, ViewportTransform, XYPosition } from '@vue-flow/core';

export const kinds = ['product', 'prompt', 'generate', 'result', 'export'] as const;
export type CanvasKind = typeof kinds[number];
export const ratios = ['1:1', '3:4', '4:5'] as const;
export const sizes = ['1K', '2K', '4K'] as const;
export const MAX_NODES = 200;
export const MAX_EDGES = 500;
export interface MarketingBrief {
  product: string;
  sellingPoints: string;
  audience: string;
  platform: 'instagram' | 'xiaohongshu' | 'generic';
  tone: string;
  locale: 'zh-CN' | 'en';
}
export interface MarketingCopy { title: string; body: string; cta: string; tags: string[]; imagePrompt: string }
export interface ImageParams { count: number; aspectRatio: typeof ratios[number]; size: typeof sizes[number] }
export interface CanvasData {
  title?: string;
  mediaId?: string;
  referenceId?: string; // Original product image for a single-result retry.
  prompt?: string;
  brief?: MarketingBrief;
  copies?: MarketingCopy[];
  params?: ImageParams;
  sceneIds?: number[]; // Stable indices of the last multi-scene run.
  status?: 'idle' | 'queued' | 'running' | 'success' | 'failed';
  taskId?: string;
  assetId?: string;
  error?: string;
  favorite?: boolean;
  hidden?: boolean;
}
export interface CanvasNode { id: string; type: CanvasKind; position: XYPosition; data: CanvasData }
export interface CanvasEdge { id: string; source: string; target: string; targetHandle: string }
export interface CanvasGraph { nodes: CanvasNode[]; edges: CanvasEdge[] }
export interface CanvasView { viewport: ViewportTransform; canvasWidth?: number }
export interface CanvasLayout extends CanvasView { positions: Record<string, XYPosition> }
export interface CanvasProject extends CanvasGraph, CanvasView {
  id: string;
  title: string;
  version: 1;
  createdAt: number;
  updatedAt: number;
  stacked: boolean;
  alternate?: CanvasLayout;
}

export function newNode(id: string, type: CanvasKind, position: XYPosition, locale: MarketingBrief['locale'] = 'zh-CN'): CanvasNode {
  const data: CanvasData = {};
  if (type === 'prompt') {
    data.prompt = '';
    data.brief = { product: '', sellingPoints: '', audience: '', platform: 'generic', tone: '', locale };
  }
  if (type === 'generate') data.params = { count: 1, aspectRatio: '1:1', size: '1K' };
  return { id, type, position, data };
}

export function canConnect(c: Connection, nodes: Pick<Node, 'id' | 'type'>[], edges: Edge[]): boolean {
  const source = nodes.find(n => n.id === c.source)?.type;
  const target = nodes.find(n => n.id === c.target)?.type;
  if (!source || c.sourceHandle || source !== c.targetHandle || edges.length >= MAX_EDGES) return false;
  if (target === 'generate' ? source !== 'product' && source !== 'prompt'
    : target === 'result' ? source !== 'generate' : target !== 'export' || source !== 'result') return false;
  return !edges.some(e => e.target === c.target && (e.source === c.source || (target !== 'export' && e.targetHandle === source)));
}

const imageFields = ['mediaId', 'favorite', 'hidden'];
const taskFields = ['params', 'status', 'taskId', 'error'];
const dataFields: Record<CanvasKind, string[]> = {
  product: imageFields, prompt: ['prompt', 'brief', 'copies'], generate: [...taskFields, 'sceneIds'],
  result: [...imageFields, ...taskFields, 'assetId', 'prompt', 'referenceId'], export: [],
};

// Never persist Vue Flow dimensions, selection, callbacks or live proxy references.
export function snapshotGraph(nodes: Node[], edges: Edge[]): CanvasGraph {
  return {
    nodes: nodes.map(({ id, type, position, data }) => {
      const fields = ['title', ...dataFields[type as CanvasKind]];
      const values = fields.filter(key => data[key] !== undefined).map(key => [key, data[key]]);
      return { id, type: type as CanvasKind, position: { x: position.x, y: position.y }, data: JSON.parse(JSON.stringify(Object.fromEntries(values))) };
    }),
    edges: edges.map(({ id, source, target, targetHandle }) => ({ id, source, target, targetHandle: targetHandle! })),
  };
}

export function layoutOf(nodes: Node[], { viewport, canvasWidth }: CanvasView): CanvasLayout {
  return { positions: Object.fromEntries(nodes.map(n => [n.id, { x: n.position.x, y: n.position.y }])), viewport: { ...viewport }, canvasWidth };
}

const slotHeight: Record<CanvasKind, number> = { product: 332, prompt: 384, generate: 444, result: 432, export: 300 };
export function vacantPosition(nodes: Pick<Node, 'position' | 'type'>[], type: CanvasKind, stacked: boolean, anchor?: XYPosition): XYPosition {
  const x = stacked ? 0 : anchor?.x ?? ({ product: 0, prompt: 0, generate: 420, result: 840, export: 1260 })[type];
  let y = anchor?.y ?? (!stacked && type === 'generate' ? 98 : 0);
  for (const n of [...nodes].sort((a, b) => a.position.y - b.position.y)) {
    if (Math.abs(n.position.x - x) >= 340 || y + slotHeight[type] <= n.position.y) continue;
    y = Math.max(y, n.position.y + slotHeight[n.type as CanvasKind]);
  }
  return { x, y };
}
export function inLayout(graph: CanvasGraph, stacked: boolean, layout?: CanvasLayout): CanvasGraph {
  const placed = graph.nodes.filter(n => layout && Object.hasOwn(layout.positions, n.id))
    .map(n => ({ ...n, position: { ...layout!.positions[n.id] } }));
  const nodes = graph.nodes.map(n => {
    const existing = placed.find(item => item.id === n.id);
    if (existing) return existing;
    const node = { ...n, position: vacantPosition(placed, n.type, stacked) };
    placed.push(node);
    return node;
  });
  return { nodes, edges: graph.edges };
}

const idOK = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && [...v].length <= max;
const label = (v: unknown, max: number) => text(v, max) && !!v.trim();
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (v: Record<string, any>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const number = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) <= 1e7;
const point = (v: unknown) => object(v) && number(v.x) && number(v.y) && only(v, ['x', 'y']);
const viewOK = (v: Record<string, any>) => object(v.viewport) && only(v.viewport, ['x', 'y', 'zoom'])
  && number(v.viewport.x) && number(v.viewport.y) && number(v.viewport.zoom) && v.viewport.zoom >= 0.2 && v.viewport.zoom <= 2
  && (v.canvasWidth === undefined || (number(v.canvasWidth) && v.canvasWidth > 0));
export const mediaIdOK = (v: unknown): v is string => typeof v === 'string' && /^(?:local_)?[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
export function validCopies(v: unknown): v is MarketingCopy[] {
  return Array.isArray(v) && v.length === 3 && v.every(c => object(c) && only(c, ['title', 'body', 'cta', 'tags', 'imagePrompt'])
    && label(c.title, 100) && label(c.body, 2000) && label(c.cta, 200) && label(c.imagePrompt, 2000)
    && Array.isArray(c.tags) && c.tags.length >= 1 && c.tags.length <= 10 && c.tags.every((tag: unknown) => label(tag, 40)));
}
export function validParams(v: unknown): v is ImageParams {
  return object(v) && only(v, ['count', 'aspectRatio', 'size']) && [1, 2, 3, 4].includes(v.count) && ratios.includes(v.aspectRatio) && sizes.includes(v.size);
}
function validData(kind: CanvasKind, d: unknown): d is CanvasData {
  if (!object(d) || !only(d, ['title', ...dataFields[kind]])) return false;
  const b = d.brief;
  if (kind === 'prompt' && !(text(d.prompt, 4000) && object(b) && only(b, ['product', 'sellingPoints', 'audience', 'tone', 'platform', 'locale'])
    && text(b.product, 120) && text(b.sellingPoints, 800) && text(b.audience, 240) && text(b.tone, 80)
    && ['instagram', 'xiaohongshu', 'generic'].includes(b.platform) && ['zh-CN', 'en'].includes(b.locale))) return false;
  return (d.title === undefined || text(d.title, 100)) && (d.mediaId === undefined || mediaIdOK(d.mediaId))
    && (d.referenceId === undefined || mediaIdOK(d.referenceId))
    && (d.sceneIds === undefined || (Array.isArray(d.sceneIds) && d.sceneIds.length > 0 && d.sceneIds.length <= 5
      && d.sceneIds.every((index: number) => Number.isInteger(index) && index >= 0 && index < 5)))
    && (d.favorite === undefined || typeof d.favorite === 'boolean') && (d.hidden === undefined || typeof d.hidden === 'boolean')
    && (d.prompt === undefined || text(d.prompt, 4000)) && (d.copies === undefined || validCopies(d.copies))
    && ((kind !== 'generate' && d.params === undefined) || validParams(d.params))
    && (d.status === undefined || ['idle', 'queued', 'running', 'success', 'failed'].includes(d.status))
    && (d.taskId === undefined || idOK(d.taskId)) && (d.assetId === undefined || idOK(d.assetId)) && (d.error === undefined || text(d.error, 500));
}

export function readProject(v: unknown): CanvasProject | null {
  if (!object(v) || !only(v, ['id', 'title', 'version', 'createdAt', 'updatedAt', 'nodes', 'edges', 'stacked', 'viewport', 'canvasWidth', 'alternate'])
    || !idOK(v.id) || v.version !== 1 || !label(v.title, 100) || typeof v.stacked !== 'boolean' || !viewOK(v)
    || !Number.isSafeInteger(v.createdAt) || v.createdAt <= 0 || !Number.isSafeInteger(v.updatedAt) || v.updatedAt < v.createdAt || v.updatedAt > 8.64e15
    || !Array.isArray(v.nodes) || v.nodes.length > MAX_NODES || !Array.isArray(v.edges) || v.edges.length > MAX_EDGES) return null;
  const alt = v.alternate;
  if (alt !== undefined && !(object(alt) && only(alt, ['positions', 'viewport', 'canvasWidth']) && viewOK(alt) && object(alt.positions)
    && Object.keys(alt.positions).length <= MAX_NODES && Object.entries(alt.positions).every(([id, pos]) => idOK(id) && point(pos)))) return null;
  const ids = new Set<string>();
  for (const n of v.nodes) {
    if (!object(n) || !only(n, ['id', 'type', 'position', 'data']) || !idOK(n.id) || ids.has(n.id) || !kinds.includes(n.type)
      || !point(n.position) || !validData(n.type, n.data)) return null;
    ids.add(n.id);
  }
  const edges: Edge[] = [];
  for (const edge of v.edges) {
    if (!object(edge) || !only(edge, ['id', 'source', 'target', 'targetHandle']) || !idOK(edge.id) || ids.has(edge.id)
      || !canConnect(edge as Connection, v.nodes, edges)) return null;
    edges.push(edge as Edge);
    ids.add(edge.id);
  }
  return v as CanvasProject;
}
