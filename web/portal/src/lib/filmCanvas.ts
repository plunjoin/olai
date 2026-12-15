import { t, tIn } from './i18n';

/**
 * 短片工坊画布。
 *
 * 节点只有图片、视频、文本三种，连线表示上游是下游的参考。
 * @图片、@视频、@文本按连入顺序编号。生成结果写回节点自己，不另建结果节点。
 *
 * 媒体只保本站 /api/media 句柄，或没有查询参数的 http(s) 地址。
 * 不保存 data URL、签名地址和模型 id。生成走现有接口，超过接口能力的连线直接拒绝，不截断、不改时长。
 */

export type FilmNodeKind = 'image' | 'video' | 'text';
export type FilmVideoMode = 'chat' | 'task';

function kindTitle(kind: FilmNodeKind): string {
  return kind === 'image' ? tIn('workflow', '图片') : kind === 'video' ? tIn('workflow', '视频') : tIn('workflow', '文本');
}

export const FILM_LIMITS = {
  nodes: 80,
  edges: 200,
  text: 8000,
  title: 120,
  imageRefs: 4,
  chatSeconds: { min: 3, max: 10 },
  taskSeconds: { min: 3, max: 15 },
} as const;

export const FILM_VIDEO_RATIOS = ['16:9', '9:16'] as const;
export const FILM_VIDEO_RESOLUTIONS = ['360p', '720p', '1080p', '4k'] as const;
export const FILM_IMAGE_RATIOS = ['auto', '1:1', '3:4', '4:5', '9:16', '16:9'] as const;
export const FILM_IMAGE_SIZES = ['1K', '2K', '4K'] as const;

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const MEDIA_HANDLE = /^\/api\/media\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export interface FilmParams {
  ratio?: string;
  duration?: number;
  resolution?: string;
  imageSize?: string;
}

export interface FilmNode {
  id: string;
  kind: FilmNodeKind;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  prompt: string;
  content: string;
  mediaUrl?: string;
  /** 本次打开页面里的文件。保存时上传，不写进记录。 */
  mediaBlob?: Blob;
  status?: 'idle' | 'running' | 'success' | 'failed';
  error?: string;
  params: FilmParams;
}

export interface FilmEdge {
  id: string;
  from: string;
  to: string;
}

export interface FilmGraph {
  nodes: FilmNode[];
  edges: FilmEdge[];
}

export interface FilmRef {
  token: string;
  node: FilmNode;
}

export type FilmPlan =
  | { ok: true; kind: 'image'; prompt: string; references: FilmNode[]; ratio: string; imageSize: string; notice?: string }
  | { ok: true; kind: 'video'; prompt: string; seconds: number; ratio: '16:9' | '9:16'; resolution: string; frame?: FilmNode }
  | { ok: true; kind: 'text'; prompt: string; notice?: string }
  | { ok: false; reason: string };

export interface FilmCanvasProject {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  version: 1;
  nodes: FilmNode[];
  edges: FilmEdge[];
}

const NODE_SIZE: Record<FilmNodeKind, { width: number; height: number }> = {
  image: { width: 244, height: 265 },
  video: { width: 180, height: 280 },
  text: { width: 320, height: 220 },
};

function newFilmId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function asText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return [...value].slice(0, max).join('');
}

function finite(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? Math.min(100000, Math.max(-100000, number)) : fallback;
}

/** 只留下可以写进项目的地址。签名查询、data URL 和 blob URL 都丢掉。 */
export function keptFilmMedia(value: unknown): string {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (MEDIA_HANDLE.test(url)) return url;
  if (/^https?:\/\//i.test(url) && url.length <= 2000 && !/[\s?#]/.test(url)) return url;
  return '';
}

export function createFilmNode(kind: FilmNodeKind, x: number, y: number): FilmNode {
  const size = NODE_SIZE[kind];
  const params: FilmParams = kind === 'text' ? {} : { ratio: '9:16' };
  if (kind === 'video') {
    params.duration = 4;
    params.resolution = '720p';
  }
  if (kind === 'image') params.imageSize = '1K';
  return {
    id: newFilmId('node'),
    kind,
    title: kindTitle(kind),
    x, y,
    width: size.width,
    height: size.height,
    prompt: '',
    content: '',
    params,
  };
}

export function filmRefs(nodes: FilmNode[], edges: FilmEdge[], nodeId: string): FilmRef[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Set<string>();
  let images = 0;
  let videos = 0;
  let texts = 0;
  const refs: FilmRef[] = [];
  for (const edge of edges) {
    if (edge.to !== nodeId || edge.from === nodeId || seen.has(edge.from)) continue;
    const node = byId.get(edge.from);
    if (!node) continue;
    seen.add(node.id);
    if (node.kind === 'image') refs.push({ token: `@图片${++images}`, node });
    else if (node.kind === 'video') refs.push({ token: `@视频${++videos}`, node });
    else refs.push({ token: `@文本${++texts}`, node });
  }
  return refs;
}

export function composeFilmPrompt(node: FilmNode, refs: FilmRef[]): string {
  const own = node.prompt.trim();
  const notes = refs
    .filter(ref => ref.node.kind === 'text' && ref.node.content.trim() && !own.includes(ref.node.content.trim()))
    .map(ref => `${ref.token}\n${ref.node.content.trim()}`);
  return [own, ...notes].filter(Boolean).join('\n\n');
}

function imageRefs(refs: FilmRef[]): FilmNode[] {
  return refs.filter(ref => ref.node.kind === 'image').map(ref => ref.node);
}

export function planFilmGeneration(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[], videoMode: FilmVideoMode): FilmPlan {
  const refs = filmRefs(nodes, edges, node.id);
  const prompt = composeFilmPrompt(node, refs);
  if (node.kind === 'text') {
    if (!node.prompt.trim()) return { ok: false, reason: t('这个节点还没有提示词。') };
    const watches = refs.some(ref => ref.node.kind !== 'text');
    return {
      ok: true,
      kind: 'text',
      prompt,
      notice: watches ? t('文本生成只会使用提示词和连入的文本，不会看参考图或参考视频。') : undefined,
    };
  }
  if (!prompt) return { ok: false, reason: t('这个节点还没有提示词。') };
  const pictures = imageRefs(refs);
  if (node.kind === 'image') {
    if (pictures.length > FILM_LIMITS.imageRefs) {
      return { ok: false, reason: t('参考图最多 {max} 张，当前连了 {count} 张。', { max: FILM_LIMITS.imageRefs, count: pictures.length }) };
    }
    const empty = pictures.find(picture => !picture.mediaUrl && !picture.mediaBlob);
    if (empty) return { ok: false, reason: t('「{title}」还没有图片。', { title: empty.title || kindTitle('image') }) };
    const ratio = node.params.ratio || '9:16';
    if (!FILM_IMAGE_RATIOS.includes(ratio as typeof FILM_IMAGE_RATIOS[number])) return { ok: false, reason: t('不支持这个图片比例。') };
    const imageSize = node.params.imageSize || '1K';
    if (!FILM_IMAGE_SIZES.includes(imageSize as typeof FILM_IMAGE_SIZES[number])) return { ok: false, reason: t('不支持这个图片清晰度。') };
    return {
      ok: true, kind: 'image', prompt, references: pictures, ratio, imageSize,
      notice: refs.some(ref => ref.node.kind === 'video') ? t('图片生成不会使用连入的视频。') : undefined,
    };
  }
  if (refs.some(ref => ref.node.kind === 'video')) {
    return { ok: false, reason: t('参考视频不能传给视频接口。把动作写进文本节点，文本会拼进提示词。') };
  }
  const limits = videoMode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds;
  if (videoMode !== 'task' && pictures.length > 0) {
    return { ok: false, reason: t('对话视频不能带参考图，最长 {seconds} 秒。', { seconds: limits.max }) };
  }
  if (pictures.length > 1) {
    return { ok: false, reason: t('出视频只能带 1 张参考图，当前连了 {count} 张。', { count: pictures.length }) };
  }
  if (pictures[0] && !pictures[0].mediaUrl && !pictures[0].mediaBlob) {
    return { ok: false, reason: t('「{title}」还没有图片。', { title: pictures[0].title || kindTitle('image') }) };
  }
  const seconds = node.params.duration ?? 4;
  if (!Number.isInteger(seconds) || seconds < limits.min || seconds > limits.max) {
    return { ok: false, reason: t('视频时长要在 {min} 到 {max} 秒之间，这个节点写了 {seconds} 秒。', { min: limits.min, max: limits.max, seconds }) };
  }
  const ratio = node.params.ratio || '9:16';
  if (ratio !== '16:9' && ratio !== '9:16') return { ok: false, reason: t('视频比例只能是 16:9 或 9:16。') };
  const resolution = node.params.resolution || '720p';
  if (!FILM_VIDEO_RESOLUTIONS.includes(resolution as typeof FILM_VIDEO_RESOLUTIONS[number])) {
    return { ok: false, reason: t('不支持这个视频清晰度。') };
  }
  return { ok: true, kind: 'video', prompt, seconds, ratio, resolution, frame: pictures[0] };
}

export function connectFilm(edges: FilmEdge[], from: string, to: string): FilmEdge[] {
  if (!from || !to || from === to || edges.some(edge => edge.from === from && edge.to === to)) return edges;
  if (edges.length >= FILM_LIMITS.edges) return edges;
  return [...edges, { id: newFilmId('edge'), from, to }];
}

function sizeOf(kind: FilmNodeKind, width: unknown, height: unknown): { width: number; height: number } {
  const fallback = NODE_SIZE[kind];
  const nextWidth = finite(width, fallback.width);
  const nextHeight = finite(height, fallback.height);
  return {
    width: Math.min(4000, Math.max(40, nextWidth || fallback.width)),
    height: Math.min(4000, Math.max(40, nextHeight || fallback.height)),
  };
}

function readParams(value: unknown, kind: FilmNodeKind): FilmParams {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const params: FilmParams = {};
  if (typeof source.ratio === 'string' && source.ratio.length <= 20) params.ratio = source.ratio;
  const duration = typeof source.duration === 'number' ? source.duration : Number(source.duration);
  if (Number.isInteger(duration) && duration >= 1 && duration <= 600) params.duration = duration;
  if (typeof source.resolution === 'string' && FILM_VIDEO_RESOLUTIONS.includes(source.resolution as typeof FILM_VIDEO_RESOLUTIONS[number])) {
    params.resolution = source.resolution;
  }
  if (typeof source.imageSize === 'string' && FILM_IMAGE_SIZES.includes(source.imageSize as typeof FILM_IMAGE_SIZES[number])) {
    params.imageSize = source.imageSize;
  }
  if (kind === 'video') {
    params.ratio ||= '9:16';
    params.duration ??= 4;
    params.resolution ||= '720p';
  }
  if (kind === 'image') {
    params.ratio ||= '9:16';
    params.imageSize ||= '1K';
  }
  return params;
}

function tooLong(value: unknown): boolean {
  return typeof value === 'string' && [...value].length > FILM_LIMITS.text;
}

/** 读 da-ai-canvas，也读本画布导出的同一份结构。重复 id 只留第一份。 */
export function importFilmGraph(raw: unknown): FilmGraph {
  if (!raw || typeof raw !== 'object') throw new Error(t('画布 JSON 无效。'));
  const doc = raw as Record<string, unknown>;
  if (doc.__canvas !== undefined && doc.__canvas !== 'da-ai-canvas') throw new Error(t('画布 JSON 无效。'));
  if (doc.version !== undefined && doc.version !== 1) throw new Error(t('画布 JSON 无效。'));
  if (!Array.isArray(doc.nodes) || !Array.isArray(doc.edges ?? [])) throw new Error(t('画布 JSON 无效。'));
  const nodes: FilmNode[] = [];
  const seen = new Set<string>();
  for (const item of doc.nodes) {
    if (!item || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    const kind = source.kind;
    if (kind !== 'image' && kind !== 'video' && kind !== 'text') continue;
    const meta = source.meta && typeof source.meta === 'object' ? source.meta as Record<string, unknown> : {};
    const settings = meta.settings && typeof meta.settings === 'object' ? meta.settings as Record<string, unknown> : {};
    if (tooLong(source.prompt) || tooLong(meta.prompt) || tooLong(source.content) || tooLong(meta.content)) {
      throw new Error(t('节点正文超过 {count} 字。', { count: FILM_LIMITS.text }));
    }
    if (validImportedId(source.id) && seen.has(source.id)) continue;
    const id = validImportedId(source.id) ? source.id : newFilmId('node');
    seen.add(id);
    const size = sizeOf(kind, source.width, source.height);
    const mediaUrl = keptFilmMedia(source.mediaUrl ?? meta.mediaUrl);
    nodes.push({
      id,
      kind,
      title: asText(source.title, FILM_LIMITS.title) || kindTitle(kind),
      x: finite(source.x, 0),
      y: finite(source.y, nodes.length * 40),
      width: size.width,
      height: size.height,
      prompt: asText(source.prompt ?? meta.prompt, FILM_LIMITS.text),
      content: asText(source.content ?? meta.content, FILM_LIMITS.text),
      ...(mediaUrl ? { mediaUrl } : {}),
      params: readParams(source.params ?? settings.params, kind),
    });
  }
  if (nodes.length > FILM_LIMITS.nodes) throw new Error(t('画布节点超过 {count} 个。', { count: FILM_LIMITS.nodes }));
  const ids = new Set(nodes.map(node => node.id));
  const edges: FilmEdge[] = [];
  const linked = new Set<string>();
  const edgeIds = new Set<string>();
  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  for (const item of rawEdges) {
    if (!item || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    const from = typeof source.from === 'string' ? source.from : source.source;
    const to = typeof source.to === 'string' ? source.to : source.target;
    if (typeof from !== 'string' || typeof to !== 'string' || from === to || !ids.has(from) || !ids.has(to)) continue;
    const key = `${from}\0${to}`;
    if (linked.has(key)) continue;
    linked.add(key);
    const id = validImportedId(source.id) && !edgeIds.has(source.id) ? source.id : newFilmId('edge');
    edgeIds.add(id);
    edges.push({ id, from, to });
  }
  if (edges.length > FILM_LIMITS.edges) throw new Error(t('画布连线超过 {count} 条。', { count: FILM_LIMITS.edges }));
  return { nodes, edges };
}

/** 新建空画布。旧分镜项目没有 version 字段，两者存在同一个短片列表里。 */
export function createFilmProject(title = ''): FilmCanvasProject {
  const now = Date.now();
  return {
    id: newFilmId('film'),
    title: asText(title.trim(), 100) || t('未命名短片'),
    createdAt: now,
    updatedAt: now,
    version: 1,
    nodes: [],
    edges: [],
  };
}

export function isFilmCanvas(value: unknown): value is FilmCanvasProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Partial<FilmCanvasProject>;
  return project.version === 1 && Array.isArray(project.nodes) && Array.isArray(project.edges);
}

/** 上次打开时中断的生成不会在服务端继续，打开后标成失败，让用户自己再跑。 */
export function settleFilmProject(project: FilmCanvasProject): FilmCanvasProject {
  if (!project.nodes.some(node => node.status === 'running')) return project;
  return {
    ...project,
    nodes: project.nodes.map(node => node.status === 'running'
      ? { ...node, status: 'failed', error: t('上次生成被中断，请重新生成。') }
      : node),
  };
}

export function removeFilmNode(graph: FilmGraph, nodeId: string): FilmGraph {
  return {
    nodes: graph.nodes.filter(node => node.id !== nodeId),
    edges: graph.edges.filter(edge => edge.from !== nodeId && edge.to !== nodeId),
  };
}

function validImportedId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

export function exportFilmGraph(graph: FilmGraph): { __canvas: 'da-ai-canvas'; version: 1; nodes: unknown[]; edges: FilmEdge[] } {
  return {
    __canvas: 'da-ai-canvas',
    version: 1,
    nodes: graph.nodes.map(node => ({
      id: node.id,
      kind: node.kind,
      title: node.title,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      meta: {
        prompt: node.prompt,
        content: node.content,
        ...(node.mediaUrl ? { mediaUrl: node.mediaUrl } : {}),
        settings: { params: node.params },
      },
    })),
    edges: graph.edges.map(edge => ({ id: edge.id, from: edge.from, to: edge.to })),
  };
}
