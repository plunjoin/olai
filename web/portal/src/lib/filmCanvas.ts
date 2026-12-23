import type { Connection, Edge, Node, XYPosition } from '@vue-flow/core';
import { t, tIn } from './i18n';
import {
  serializeWorkshop, workshopPromptLines, shotDialogueLines, collectVideoFrameLayers,
  type FilmWorkshop,
} from './filmWorkshop';

/**
 * 短片工坊画布（原视频画布）。
 *
 * 节点有图片、视频、文本、成片四种。连线表示上游是下游的参考；
 * 连进成片的视频按连线顺序排成分镜，在本机拼成一段完整视频。
 * @图片、@视频、@文本、@成片按连入顺序编号。生成结果写回节点自己，不另建结果节点。
 *
 * 媒体只保本站 /api/media 句柄，或没有查询参数的 http(s) 地址。
 * 不保存 data URL 和签名地址。生成模型只存公开别名，不存上游 id。
 * 生成走现有接口，超过接口能力的连线直接拒绝，不截断、不改时长。
 * 成片不调视频接口：分镜不足两段、或任一段还没有视频，都直接说明原因，不跳过。
 */

export type FilmNodeKind = 'image' | 'video' | 'text' | 'film';
export type FilmVideoMode = 'chat' | 'task';

function kindTitle(kind: FilmNodeKind): string {
  if (kind === 'image') return tIn('workflow', '图片');
  if (kind === 'video') return tIn('workflow', '视频');
  if (kind === 'film') return tIn('workflow', '成片');
  return tIn('workflow', '文本');
}

export const FILM_LIMITS = {
  nodes: 80,
  edges: 200,
  text: 8000,
  title: 120,
  /** 景别 / 运镜短字段。 */
  craft: 200,
  /** 剧作分析。 */
  drama: 2000,
  /** 分镜上自带的参考图/参考视频。 */
  shotAttachments: 4,
  shotAttachmentNote: 1000,
  shotAttachmentAnalysis: 4000,
  /** 一次拆分镜最多这么多段。漫剧一集常超过 12；再多会续拆或提示节点上限。 */
  boardShots: 36,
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
  /** 成片上选的视频模型公开别名。空着用账号默认。 */
  modelId?: string;
  /** 拆分镜时的目标总时长，秒。 */
  targetSeconds?: number;
  /** 有视频之后的入点、出点，秒。没填就从头播到生成时长。 */
  trimIn?: number;
  trimOut?: number;
}

/** 挂在分镜卡片上的参考图或参考视频，不必另建节点再连线。 */
export interface FilmShotAttachment {
  id: string;
  kind: 'image' | 'video';
  mediaUrl?: string;
  /** 本次打开页面里的文件。保存时上传，不写进记录。 */
  mediaBlob?: Blob;
  /** 用户备注，不是画面分析。 */
  note?: string;
  /** 对参考视频抽帧后得到的运镜/动作分析。 */
  analysis?: string;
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
  /** 景别和机位，例如：特写、中景、俯拍。分镜可选。 */
  framing?: string;
  /** 运镜，例如：固定、推进、横移。分镜可选。 */
  cameraMovement?: string;
  /** 剧作分析：这一镜在故事里做什么、情绪和前后衔接。分镜可选。 */
  dramaAnalysis?: string;
  /**
   * 当分镜视频被别的镜头当参考时，缓存的画面分析。
   * 有分析才写入生成提示词；标题不算分析。
   */
  analysis?: string;
  /** 分镜卡片上直接挂的参考图/参考视频。 */
  attachments?: FilmShotAttachment[];
  /** 对白 / 旁白，合成时可烧进字幕并导出 SRT。 */
  dialogue?: string;
  /** 音效备注，写入生成提示词。 */
  soundNotes?: string;
  /** 挂到本镜的角色库 / 元素 / 道具 / 服装 / 剧情 id。 */
  elementIds?: string[];
  /** 关键帧：作视频生成的首帧参考图。 */
  keyframeUrl?: string;
  keyframeBlob?: Blob;
  /** 本镜是否用上一镜末帧作参考（覆盖项目默认时可单独关）。 */
  usePreviousFrame?: boolean;
  /** task 模式下连续长镜头的上一镜视频任务 id。 */
  videoRemoteId?: string;
  /** 关键帧生成状态，失败时可单独或批量重新生成。 */
  keyframeStatus?: 'pending' | 'completed' | 'failed';
  keyframeError?: string;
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

export type FilmMediaSource = { mediaUrl?: string; mediaBlob?: Blob; title?: string; captureLastFrame?: boolean };

export type FilmPlan =
  | { ok: true; kind: 'image'; prompt: string; references: FilmNode[]; ratio: string; imageSize: string; notice?: string }
  | { ok: true; kind: 'video'; prompt: string; seconds: number; ratio: '16:9' | '9:16'; resolution: string; frame?: FilmMediaSource; frames?: FilmMediaSource[]; composeSheet?: boolean; extendFrom?: string; capturePreviousFrame?: boolean; notice?: string }
  | { ok: true; kind: 'text'; prompt: string; notice?: string }
  | { ok: false; reason: string };

export interface FilmAssemblyShot {
  node: FilmNode;
  index: number;
  /** 拼进成片的长度。有视频并且裁过时是出点减入点，否则是生成时长。 */
  duration: number;
  /** 从源视频的这一秒开始播。没裁就是 0。 */
  trimIn: number;
}

export interface FilmBoardShot {
  prompt: string;
  seconds: number;
}

export interface FilmBoardAssignment {
  write: { id: string; prompt: string; seconds: number }[];
  add: FilmBoardShot[];
  clear: string[];
}

export type FilmAssemblyPlan =
  | { ok: true; shots: FilmAssemblyShot[]; ratio: '16:9' | '9:16'; width: number; height: number }
  | { ok: false; reason: string };

export interface FilmCanvasProject {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  version: 1;
  nodes: FilmNode[];
  edges: FilmEdge[];
  /** 角色库、元素、道具、服装、剧情与风格锁定等项目级管理。 */
  workshop?: FilmWorkshop;
}

/**
 * 卡片占位高：分镜卡含对白、音效、角色挂接、关键帧后远高于旧版 500/980。
 * 实际排版优先用 Vue Flow 测到的 dimensions；这里只作未测量前的下限。
 */
const NODE_SIZE: Record<FilmNodeKind, { width: number; height: number }> = {
  image: { width: 320, height: 360 },
  video: { width: 320, height: 1520 },
  text: { width: 320, height: 280 },
  film: { width: 320, height: 920 },
};
export const PLACE_GAP = 48;

/** 分镜纵向堆叠步长：取 NODE_SIZE、存盘 height、已渲染 dimensions 的最大值。 */
export function filmNodeStackHeight(node: {
  height?: number;
  dimensions?: { height?: number };
  data?: { height?: number; kind?: FilmNodeKind };
}, kind: FilmNodeKind = 'video'): number {
  const resolved = node.data?.kind ?? kind;
  const fallback = NODE_SIZE[resolved]?.height ?? NODE_SIZE.video.height;
  const stored = Number(node.data?.height ?? node.height) || 0;
  const measured = Number(node.dimensions?.height) || 0;
  return Math.max(fallback, stored, measured);
}

export function nextFilmShotAnchor(
  previous: { x: number; y: number; height?: number; dimensions?: { height?: number }; data?: { height?: number; kind?: FilmNodeKind } },
  kind: FilmNodeKind = 'video',
): { x: number; y: number } {
  return { x: previous.x, y: previous.y + filmNodeStackHeight(previous, kind) + PLACE_GAP };
}

export function filmShotsNeedReflow(
  shots: Array<{ x: number; y: number; height: number }>,
  gap = PLACE_GAP,
): boolean {
  for (let i = 1; i < shots.length; i += 1) {
    const prev = shots[i - 1];
    const cur = shots[i];
    if (Math.abs(prev.x - cur.x) > 80) continue;
    if (cur.y + 0.5 < prev.y + prev.height + gap) return true;
  }
  return false;
}

/** 把连到同一成片的分镜按边序纵向排开，避免卡片重叠。已分开则返回 null。 */
export function reflowFilmShotStack(
  filmId: string,
  layout: Array<{ id: string; x: number; y: number; height: number; kind: FilmNodeKind }>,
  edges: FilmEdge[],
): Array<{ id: string; x: number; y: number }> | null {
  const order = edges.filter(edge => edge.to === filmId).map(edge => edge.from);
  const byId = new Map(layout.map(node => [node.id, node]));
  const shots = order
    .map(id => byId.get(id))
    .filter((node): node is { id: string; x: number; y: number; height: number; kind: FilmNodeKind } => !!node && node.kind === 'video');
  if (shots.length < 2) return null;
  const sized = shots.map(shot => ({
    id: shot.id,
    x: shot.x,
    y: shot.y,
    height: Math.max(shot.height, NODE_SIZE.video.height),
  }));
  if (!filmShotsNeedReflow(sized)) return null;
  const x = sized[0].x;
  let y = sized[0].y;
  const next: Array<{ id: string; x: number; y: number }> = [];
  for (const shot of sized) {
    next.push({ id: shot.id, x, y });
    y += shot.height + PLACE_GAP;
  }
  return next;
}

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
  let films = 0;
  const refs: FilmRef[] = [];
  for (const edge of edges) {
    if (edge.to !== nodeId || edge.from === nodeId || seen.has(edge.from)) continue;
    const node = byId.get(edge.from);
    if (!node) continue;
    seen.add(node.id);
    if (node.kind === 'image') refs.push({ token: `@图片${++images}`, node });
    else if (node.kind === 'video') refs.push({ token: `@视频${++videos}`, node });
    else if (node.kind === 'film') refs.push({ token: `@成片${++films}`, node });
    else refs.push({ token: `@文本${++texts}`, node });
  }
  return refs;
}

/** 分镜上的景别、运镜、剧作分析。空字段不写进提示词。 */
export function filmCraftLines(node: FilmNode): string[] {
  const lines: string[] = [];
  const framing = node.framing?.trim();
  const camera = node.cameraMovement?.trim();
  const drama = node.dramaAnalysis?.trim();
  if (framing) lines.push(t('景别和机位：{value}', { value: framing }));
  if (camera) lines.push(t('运镜：{value}', { value: camera }));
  if (drama) lines.push(t('剧作分析：{value}', { value: drama }));
  return lines;
}

export function newFilmAttachmentId(): string {
  return newFilmId('ref');
}

export function shotAttachments(node: FilmNode): FilmShotAttachment[] {
  return Array.isArray(node.attachments) ? node.attachments : [];
}

/** 有提示词、镜头卡字段，或可用的参考时，就算还没写 prompt 也可以生成。 */
export function shotReadyForGeneration(node: FilmNode, edgeRefs: FilmRef[] = []): boolean {
  if (node.prompt.trim()) return true;
  if (node.framing?.trim() || node.cameraMovement?.trim() || node.dramaAnalysis?.trim()) return true;
  if (node.dialogue?.trim() || node.soundNotes?.trim()) return true;
  if (node.elementIds?.length) return true;
  if (node.keyframeUrl || node.keyframeBlob) return true;
  if (shotAttachments(node).some(item => item.mediaUrl || item.mediaBlob)) return true;
  return edgeRefs.some(ref => {
    if (ref.node.kind === 'text') return !!ref.node.content.trim();
    if (ref.node.kind === 'image' || ref.node.kind === 'video') return !!(ref.node.mediaUrl || ref.node.mediaBlob);
    return false;
  });
}

function attachmentMotionBlock(item: FilmShotAttachment, index: number): string {
  const token = item.kind === 'image' ? t('挂载参考图 {index}', { index }) : t('挂载参考视频 {index}', { index });
  const lines: string[] = [token];
  const analysis = item.analysis?.trim();
  const note = item.note?.trim();
  if (item.kind === 'video') {
    if (analysis) lines.push(t('画面分析：{value}', { value: analysis }));
    else lines.push(t('参考视频尚未完成画面分析'));
  }
  if (note) lines.push(t('用户备注：{value}', { value: note }));
  return lines.join('\n');
}

/**
 * 参考视频接口收不了文件。优先使用抽帧画面分析；用户备注单独标注。
 * 没有分析时不会把标题冒充成对画面的描述。
 */
export function filmReferenceMotionNotes(refs: FilmRef[], attachments: FilmShotAttachment[] = []): string[] {
  const fromEdges = refs
    .filter(ref => ref.node.kind === 'video')
    .map(ref => {
      const lines = [ref.token, t('动作与运镜参考（无法直接传视频文件）') + '：'];
      const analysis = ref.node.analysis?.trim();
      const note = ref.node.content.trim();
      const craft = filmCraftLines(ref.node);
      if (analysis) lines.push(t('画面分析：{value}', { value: analysis }));
      else lines.push(t('参考视频尚未完成画面分析'));
      if (note) lines.push(t('用户备注：{value}', { value: note }));
      if (craft.length) lines.push(...craft);
      return lines.join('\n');
    });
  let images = 0;
  let videos = 0;
  const fromAttachments = attachments
    .filter(item => item.mediaUrl || item.mediaBlob)
    .map(item => attachmentMotionBlock(item, item.kind === 'image' ? ++images : ++videos));
  return [...fromAttachments, ...fromEdges];
}

export function composeFilmPrompt(node: FilmNode, refs: FilmRef[], workshop?: FilmWorkshop): string {
  const own = node.prompt.trim();
  const craft = node.kind === 'video' ? filmCraftLines(node) : [];
  const workshopLines = node.kind === 'video' ? workshopPromptLines(workshop, node.elementIds) : [];
  const dialogue = node.kind === 'video' ? shotDialogueLines(node) : [];
  const notes = refs
    .filter(ref => ref.node.kind === 'text' && ref.node.content.trim() && !own.includes(ref.node.content.trim()))
    .map(ref => `${ref.token}
${ref.node.content.trim()}`);
  const motion = node.kind === 'video'
    ? filmReferenceMotionNotes(refs, shotAttachments(node))
    : [];
  const attachedImageNotes = node.kind === 'video'
    ? shotAttachments(node)
      .filter(item => item.kind === 'image' && (item.mediaUrl || item.mediaBlob) && item.note?.trim())
      .map((item, index) => t('挂载参考图 {index}', { index: index + 1 }) + '\n' + t('用户备注：{value}', { value: item.note!.trim() }))
    : [];
  return [...workshopLines, ...craft, ...dialogue, own, ...notes, ...attachedImageNotes, ...motion].filter(Boolean).join('\n\n');
}

function imageRefs(refs: FilmRef[]): FilmNode[] {
  return refs.filter(ref => ref.node.kind === 'image').map(ref => ref.node);
}


function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** 有视频并且入点出点成对时，只播这一段。不成对就从头播到生成时长。 */
export function filmShotSpan(node: FilmNode): { start: number; length: number } {
  const planned = node.params.duration ?? 4;
  const start = node.params.trimIn;
  const end = node.params.trimOut;
  const pair = typeof start === 'number' && typeof end === 'number'
    && start >= 0 && start < 30 && end > start && end <= 30 && end - start >= 0.3 && end - start <= 30;
  if (!pair) return { start: 0, length: planned };
  return { start: roundTenth(start), length: roundTenth(end - start) };
}

/** 连进成片的视频按连线顺序成为分镜。图片和文本不计入，也不算失败。 */
export function planFilmAssembly(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[]): FilmAssemblyPlan {
  if (node.kind !== 'film') return { ok: false, reason: t('只有成片节点能合成视频。') };
  const shots = filmRefs(nodes, edges, node.id)
    .filter(ref => ref.node.kind === 'video')
    .map((ref, index) => {
      const hasMedia = !!(ref.node.mediaUrl || ref.node.mediaBlob);
      const span = filmShotSpan(ref.node);
      return {
        node: ref.node,
        index: index + 1,
        duration: hasMedia ? span.length : (ref.node.params.duration ?? 4),
        trimIn: hasMedia ? span.start : 0,
      };
    });
  if (shots.length < 2) {
    return { ok: false, reason: t('成片至少要连入 2 段视频。一段几秒的视频用对话框就能做。') };
  }
  const missing = shots.find(shot => !shot.node.mediaUrl && !shot.node.mediaBlob);
  if (missing) {
    return { ok: false, reason: t('分镜 {index}「{title}」还没有视频。', { index: missing.index, title: missing.node.title || kindTitle('video') }) };
  }
  const ratio = node.params.ratio === '16:9' ? '16:9' : '9:16';
  return {
    ok: true,
    shots,
    ratio,
    width: ratio === '16:9' ? 1280 : 720,
    height: ratio === '16:9' ? 720 : 1280,
  };
}

/** 成片上还没有视频、但已经写了提示词的分镜。已有视频的分镜不重跑。 */
export function filmShotsToGenerate(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[]): FilmNode[] {
  return filmRefs(nodes, edges, node.id)
    .filter(ref => ref.node.kind === 'video' && !ref.node.mediaUrl && !ref.node.mediaBlob)
    .filter(ref => shotReadyForGeneration(ref.node, filmRefs(nodes, edges, ref.node.id)))
    .map(ref => ref.node);
}

/** 还有分镜既没视频也没提示词时，不能开始生成。否则会先花掉已写好的那几段，再因为空的那段拼不成。 */
export function filmHeldReason(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[]): string {
  if (node.kind !== 'film') return '';
  const shots = filmRefs(nodes, edges, node.id)
    .filter(ref => ref.node.kind === 'video')
    .map((ref, index) => ({ node: ref.node, index: index + 1 }));
  if (shots.length < 2) {
    const plan = planFilmAssembly(node, nodes, edges);
    return plan.ok ? '' : plan.reason;
  }
  const missing = shots.find(shot => !shot.node.mediaUrl && !shot.node.mediaBlob
    && !shotReadyForGeneration(shot.node, filmRefs(nodes, edges, shot.node.id)));
  if (!missing) return '';
  const label = t('分镜 {index}', { index: missing.index });
  return missing.node.title === label
    ? t('先给分镜 {index} 写提示词、镜头卡或挂上参考，或上传一段视频。', { index: missing.index })
    : t('先给分镜 {index}「{title}」写提示词、镜头卡或挂上参考，或上传一段视频。', { index: missing.index, title: missing.node.title });
}

export function planFilmGeneration(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[], videoMode: FilmVideoMode, workshop?: FilmWorkshop, extendFrom?: string): FilmPlan {
  if (node.kind === 'film') {
    return { ok: false, reason: t('成片由连入的分镜在本机拼接，不单独生成。') };
  }
  const refs = filmRefs(nodes, edges, node.id);
  const prompt = node.kind === 'video' ? filmStoryPrompt(node, nodes, edges, workshop) : composeFilmPrompt(node, refs, workshop);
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
  if (node.kind === 'video') {
    if (!shotReadyForGeneration(node, refs)) {
      return { ok: false, reason: t('这个分镜还没有提示词、镜头卡或参考。') };
    }
  } else if (!prompt) {
    return { ok: false, reason: t('这个节点还没有提示词。') };
  }
  const attachedImages = shotAttachments(node).filter(item => item.kind === 'image' && (item.mediaUrl || item.mediaBlob));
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
  // 参考视频不能作为 inputReference 上传；画面分析与备注已写进提示词。
  // 视频接口只收 1 张参考图：多来源时在浏览器合成一张参考拼图再上传。
  const limits = videoMode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds;
  const imageCount = pictures.length + attachedImages.length;
  const prefersSpecialFrame = !!(node.keyframeUrl || node.keyframeBlob || extendFrom
    || node.usePreviousFrame || workshop?.usePreviousFrame
    || (node.elementIds || []).length);
  if (videoMode !== 'task' && imageCount > 0 && !prefersSpecialFrame) {
    return { ok: false, reason: t('对话视频不能带参考图，最长 {seconds} 秒。', { seconds: limits.max }) };
  }
  if (pictures[0] && !pictures[0].mediaUrl && !pictures[0].mediaBlob) {
    return { ok: false, reason: t('「{title}」还没有图片。', { title: pictures[0].title || kindTitle('image') }) };
  }
  if (shotAttachments(node).length > FILM_LIMITS.shotAttachments) {
    return { ok: false, reason: t('分镜参考最多 {max} 个，当前有 {count} 个。', { max: FILM_LIMITS.shotAttachments, count: shotAttachments(node).length }) };
  }
  const seconds = node.params.duration ?? 4;
  if (!Number.isInteger(seconds) || seconds < limits.min || seconds > limits.max) {
    return { ok: false, reason: t('视频时长要在 {min} 到 {max} 秒之间，这个节点写了 {seconds} 秒。', { min: limits.min, max: limits.max, seconds }) };
  }
  const fed = filmFedBy(node.id, nodes, edges);
  const ratio = fed ? (fed.params.ratio === '16:9' ? '16:9' : '9:16') : (node.params.ratio || '9:16');
  if (ratio !== '16:9' && ratio !== '9:16') return { ok: false, reason: t('视频比例只能是 16:9 或 9:16。') };
  const resolution = node.params.resolution || '720p';
  if (!FILM_VIDEO_RESOLUTIONS.includes(resolution as typeof FILM_VIDEO_RESOLUTIONS[number])) {
    return { ok: false, reason: t('不支持这个视频清晰度。') };
  }
  const hasVideoRef = refs.some(ref => ref.node.kind === 'video')
    || shotAttachments(node).some(item => item.kind === 'video' && (item.mediaUrl || item.mediaBlob));
  const attachedSources: FilmMediaSource[] = attachedImages.map(item => ({
    mediaUrl: item.mediaUrl, mediaBlob: item.mediaBlob, title: t('挂载参考图'),
  }));
  const edgeSources: FilmMediaSource[] = pictures.map(picture => ({
    mediaUrl: picture.mediaUrl, mediaBlob: picture.mediaBlob, title: picture.title,
  }));
  const previous = previousFilmShot(node.id, nodes, edges);
  const collected = collectVideoFrameLayers({
    node,
    workshop,
    attachedImages: attachedSources,
    edgeImages: edgeSources,
    previousShot: previous,
    videoMode,
    extendFrom,
  });
  const notices: string[] = [];
  if (hasVideoRef) notices.push(t('参考视频不能直接传给视频接口，已把抽帧画面分析写进提示词。'));
  if (collected.note) notices.push(collected.note);
  if (collected.extend) {
    return {
      ok: true, kind: 'video', prompt, seconds, ratio, resolution,
      extendFrom, notice: notices.join(' '),
    };
  }
  const frames = collected.layers.map(layer => ({
    ...layer.frame,
    title: layer.label || layer.frame.title,
    captureLastFrame: layer.captureLastFrame,
  }));
  const capturePreviousFrame = frames.some(frame => frame.captureLastFrame);
  if (frames.length === 0) {
    return {
      ok: true, kind: 'video', prompt, seconds, ratio, resolution,
      notice: notices.length ? notices.join(' ') : undefined,
    };
  }
  if (frames.length === 1) {
    return {
      ok: true, kind: 'video', prompt, seconds, ratio, resolution,
      frame: frames[0], frames, capturePreviousFrame, notice: notices.join(' '),
    };
  }
  return {
    ok: true,
    kind: 'video',
    prompt,
    seconds,
    ratio,
    resolution,
    frame: frames[0],
    frames,
    composeSheet: true,
    capturePreviousFrame,
    notice: notices.join(' '),
  };
}

/** 连进成片的分镜把整条片子和前面几段带上，后面一段才知道前面演了什么。 */
export function filmStoryPrompt(node: FilmNode, nodes: FilmNode[], edges: FilmEdge[], workshop?: FilmWorkshop): string {
  const own = composeFilmPrompt(node, filmRefs(nodes, edges, node.id), workshop);
  const film = filmFedBy(node.id, nodes, edges);
  if (!film) return own;
  const shots = filmRefs(nodes, edges, film.id).filter(ref => ref.node.kind === 'video');
  const index = shots.findIndex(ref => ref.node.id === node.id);
  const earlier = shots.slice(Math.max(0, index - 3), Math.max(0, index))
    .map(ref => asText(ref.node.prompt.trim() || ref.node.dialogue?.trim() || '', 120))
    .filter(Boolean);
  const plot = asText((workshop?.script || workshop?.idea || film.content).trim(), 800);
  const lines: string[] = [];
  if (plot) lines.push(t('整条片子：{idea}', { idea: plot }));
  if (earlier.length) lines.push(t('前面的分镜：{shots}', { shots: earlier.join(' / ') }));
  if (own) lines.push(own);
  return lines.join('\n');
}

/** 成片顺序里本镜的前一个视频分镜。 */
export function previousFilmShot(nodeId: string, nodes: FilmNode[], edges: FilmEdge[]): FilmNode | undefined {
  const film = filmFedBy(nodeId, nodes, edges);
  if (!film) return undefined;
  const shots = filmRefs(nodes, edges, film.id).filter(ref => ref.node.kind === 'video');
  const index = shots.findIndex(ref => ref.node.id === nodeId);
  if (index <= 0) return undefined;
  return shots[index - 1]?.node;
}

/** 这段视频如果连进了成片，比例跟成片走，避免一段横屏被塞进竖屏成片。 */
export function filmFedBy(nodeId: string, nodes: FilmNode[], edges: FilmEdge[]): FilmNode | undefined {
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const edge of edges) {
    if (edge.from !== nodeId) continue;
    const target = byId.get(edge.to);
    if (target?.kind === 'film') return target;
  }
  return undefined;
}

/** 只交换两条视频连线的先后，文本和图片连线留在原地。到头了就不动。 */
export function reorderFilmShot(nodes: FilmNode[], edges: FilmEdge[], filmId: string, shotId: string, direction: -1 | 1): FilmEdge[] | undefined {
  const videos = new Set(nodes.filter(node => node.kind === 'video').map(node => node.id));
  const indexes = edges.reduce<number[]>((list, edge, index) => {
    if (edge.to === filmId && videos.has(edge.from)) list.push(index);
    return list;
  }, []);
  const place = indexes.findIndex(index => edges[index].from === shotId);
  const target = place + direction;
  if (place < 0 || target < 0 || target >= indexes.length) return undefined;
  const next = edges.slice();
  const from = indexes[place];
  const to = indexes[target];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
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
  if (kind === 'film') params.ratio ||= '9:16';
  if (kind === 'film' && typeof source.modelId === 'string' && ID_PATTERN.test(source.modelId)) params.modelId = source.modelId;
  const targetSeconds = typeof source.targetSeconds === 'number' ? source.targetSeconds : Number(source.targetSeconds);
  if (kind === 'film' && Number.isInteger(targetSeconds) && targetSeconds >= 6 && targetSeconds <= 180) params.targetSeconds = targetSeconds;
  const trimIn = typeof source.trimIn === 'number' ? source.trimIn : Number(source.trimIn);
  const trimOut = typeof source.trimOut === 'number' ? source.trimOut : Number(source.trimOut);
  if (kind === 'video' && Number.isFinite(trimIn) && Number.isFinite(trimOut) && trimIn >= 0 && trimIn < 30 && trimOut > trimIn && trimOut <= 30 && trimOut - trimIn >= 0.3) {
    params.trimIn = roundTenth(trimIn);
    params.trimOut = roundTenth(trimOut);
  }
  return params;
}

/** 把拆好的分镜填进还没有视频的空位。已有视频的分镜不动。多出来的去新建，多出来的空位只删提示词也是空的。 */
export function assignFilmBoard(
  filmId: string,
  nodes: FilmNode[],
  edges: FilmEdge[],
  board: FilmBoardShot[],
  maxShots = FILM_LIMITS.boardShots,
): FilmBoardAssignment {
  const slots = filmRefs(nodes, edges, filmId)
    .filter(ref => ref.node.kind === 'video' && !ref.node.mediaUrl && !ref.node.mediaBlob)
    .map(ref => ref.node);
  const room = Math.max(0, FILM_LIMITS.nodes - nodes.length);
  const usable = board.slice(0, Math.min(maxShots, slots.length + room));
  const write = usable.slice(0, slots.length).map((shot, index) => ({
    id: slots[index].id,
    prompt: shot.prompt,
    seconds: shot.seconds,
  }));
  return {
    write,
    add: usable.slice(slots.length),
    clear: slots.slice(usable.length).filter(node => !node.prompt.trim()).map(node => node.id),
  };
}

function tooLong(value: unknown): boolean {
  return typeof value === 'string' && [...value].length > FILM_LIMITS.text;
}

function craftTooLong(value: unknown, max: number): boolean {
  return typeof value === 'string' && [...value].length > max;
}

function readAttachments(raw: unknown): FilmShotAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: FilmShotAttachment[] = [];
  for (const entry of raw.slice(0, FILM_LIMITS.shotAttachments)) {
    if (!entry || typeof entry !== 'object') continue;
    const source = entry as Record<string, unknown>;
    const kind = source.kind === 'video' ? 'video' : source.kind === 'image' ? 'image' : '';
    if (!kind) continue;
    if (craftTooLong(source.note, FILM_LIMITS.shotAttachmentNote) || craftTooLong(source.analysis, FILM_LIMITS.shotAttachmentAnalysis)) {
      throw new Error(t('分镜参考字段过长。'));
    }
    const mediaUrl = keptFilmMedia(source.mediaUrl);
    const note = asText(source.note, FILM_LIMITS.shotAttachmentNote);
    const analysis = asText(source.analysis, FILM_LIMITS.shotAttachmentAnalysis);
    const id = validImportedId(source.id) ? source.id : newFilmId('ref');
    items.push({
      id,
      kind,
      ...(mediaUrl ? { mediaUrl } : {}),
      ...(note ? { note } : {}),
      ...(analysis ? { analysis } : {}),
    });
  }
  return items.length ? items : undefined;
}

function writeAttachments(list: FilmShotAttachment[] | undefined) {
  if (!list?.length) return undefined;
  return list.slice(0, FILM_LIMITS.shotAttachments).map(item => ({
    id: item.id,
    kind: item.kind,
    ...(item.mediaUrl ? { mediaUrl: keptFilmMedia(item.mediaUrl) } : {}),
    ...(item.note?.trim() ? { note: asText(item.note, FILM_LIMITS.shotAttachmentNote) } : {}),
    ...(item.analysis?.trim() ? { analysis: asText(item.analysis, FILM_LIMITS.shotAttachmentAnalysis) } : {}),
  })).filter(item => item.mediaUrl || item.note || item.analysis);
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
    if (kind !== 'image' && kind !== 'video' && kind !== 'text' && kind !== 'film') continue;
    const meta = source.meta && typeof source.meta === 'object' ? source.meta as Record<string, unknown> : {};
    const settings = meta.settings && typeof meta.settings === 'object' ? meta.settings as Record<string, unknown> : {};
    if (tooLong(source.prompt) || tooLong(meta.prompt) || tooLong(source.content) || tooLong(meta.content)) {
      throw new Error(t('节点正文超过 {count} 字。', { count: FILM_LIMITS.text }));
    }
    if (craftTooLong(source.framing ?? meta.framing, FILM_LIMITS.craft)
      || craftTooLong(source.cameraMovement ?? meta.cameraMovement, FILM_LIMITS.craft)
      || craftTooLong(source.dramaAnalysis ?? meta.dramaAnalysis, FILM_LIMITS.drama)
      || craftTooLong(source.analysis ?? meta.analysis, FILM_LIMITS.shotAttachmentAnalysis)) {
      throw new Error(t('分镜镜头卡字段过长。'));
    }
    if (validImportedId(source.id) && seen.has(source.id)) continue;
    const id = validImportedId(source.id) ? source.id : newFilmId('node');
    seen.add(id);
    const size = sizeOf(kind, source.width, source.height);
    const mediaUrl = keptFilmMedia(source.mediaUrl ?? meta.mediaUrl);
    const framing = asText(source.framing ?? meta.framing, FILM_LIMITS.craft);
    const cameraMovement = asText(source.cameraMovement ?? meta.cameraMovement, FILM_LIMITS.craft);
    const dramaAnalysis = asText(source.dramaAnalysis ?? meta.dramaAnalysis, FILM_LIMITS.drama);
    const analysis = asText(source.analysis ?? meta.analysis, FILM_LIMITS.shotAttachmentAnalysis);
    const attachments = readAttachments(source.attachments ?? meta.attachments);
    const dialogue = asText(source.dialogue ?? meta.dialogue, FILM_LIMITS.text);
    const soundNotes = asText(source.soundNotes ?? meta.soundNotes, FILM_LIMITS.craft);
    const keyframeUrl = keptFilmMedia(source.keyframeUrl ?? meta.keyframeUrl);
    const rawElementIds = source.elementIds ?? meta.elementIds;
    const elementIds = Array.isArray(rawElementIds)
      ? [...new Set(rawElementIds.filter((id: unknown): id is string => typeof id === 'string' && !!id))].slice(0, 20)
      : undefined;
    const usePreviousFrame = source.usePreviousFrame === true || meta.usePreviousFrame === true
      ? true
      : (source.usePreviousFrame === false || meta.usePreviousFrame === false ? false : undefined);
    const keyframeStatusRaw = source.keyframeStatus ?? meta.keyframeStatus;
    const keyframeStatus = keyframeStatusRaw === 'completed' || keyframeStatusRaw === 'failed' ? keyframeStatusRaw : undefined;
    const keyframeError = keyframeStatus === 'failed' ? asText(source.keyframeError ?? meta.keyframeError, 500) : '';
    const videoRemoteId = typeof (source.videoRemoteId ?? meta.videoRemoteId) === 'string'
      ? asText(source.videoRemoteId ?? meta.videoRemoteId, 120)
      : '';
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
      ...(framing ? { framing } : {}),
      ...(cameraMovement ? { cameraMovement } : {}),
      ...(dramaAnalysis ? { dramaAnalysis } : {}),
      ...(analysis ? { analysis } : {}),
      ...(attachments ? { attachments } : {}),
      ...(dialogue ? { dialogue } : {}),
      ...(soundNotes ? { soundNotes } : {}),
      ...(elementIds?.length ? { elementIds } : {}),
      ...(keyframeUrl ? { keyframeUrl } : {}),
      ...(usePreviousFrame !== undefined ? { usePreviousFrame } : {}),
      ...(videoRemoteId ? { videoRemoteId } : {}),
      ...(keyframeStatus ? { keyframeStatus } : {}),
      ...(keyframeError ? { keyframeError } : {}),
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
    workshop: {
      idea: '',
      script: '',
      styleBible: { appearance: '', wardrobe: '', artStyle: '', palette: '' },
      elements: [],
      useContinuousShot: false,
      usePreviousFrame: true,
      includeSubtitles: true,
    },
  };
}

export function isFilmCanvas(value: unknown): value is FilmCanvasProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Partial<FilmCanvasProject>;
  return project.version === 1 && Array.isArray(project.nodes) && Array.isArray(project.edges);
}

// 记录经过 JSON 序列化后，内存里的 Blob 会变成普通对象 {}。读回时丢掉这些假 Blob，
// 否则 createObjectURL 会抛错，自动合并成片也会失败。
function dropFakeBlob<T extends object, K extends keyof T>(target: T, key: K): T {
  const value = target[key];
  if (value === undefined || value instanceof Blob) return target;
  const copy = { ...target };
  delete copy[key];
  return copy;
}
function dropFakeMediaBlobs(project: FilmCanvasProject): FilmCanvasProject {
  let changed = false;
  const nodes = project.nodes.map(node => {
    let next = dropFakeBlob(dropFakeBlob(node, 'mediaBlob'), 'keyframeBlob');
    if (next.attachments?.some(item => item.mediaBlob !== undefined && !(item.mediaBlob instanceof Blob))) {
      next = { ...next, attachments: next.attachments.map(item => dropFakeBlob(item, 'mediaBlob')) };
    }
    if (next !== node) changed = true;
    return next;
  });
  let workshop = project.workshop;
  if (workshop) {
    let next = dropFakeBlob(workshop, 'musicBlob');
    if (next.elements?.some(el => el.referenceBlob !== undefined && !(el.referenceBlob instanceof Blob))) {
      next = { ...next, elements: next.elements.map(el => dropFakeBlob(el, 'referenceBlob')) };
    }
    if (next !== workshop) { workshop = next; changed = true; }
  }
  return changed ? { ...project, nodes, workshop } : project;
}

/** 上次打开时中断的生成不会在服务端继续，打开后标成失败，让用户自己再跑。 */
export function settleFilmProject(input: FilmCanvasProject): FilmCanvasProject {
  const project = dropFakeMediaBlobs(input);
  const nodesRunning = project.nodes.some(node => node.status === 'running');
  const musicPending = project.workshop?.musicStatus === 'pending';
  if (!nodesRunning && !musicPending) return project;
  return {
    ...project,
    nodes: project.nodes.map(node => node.status !== 'running' ? node
      // 已经有视频或图片的节点（例如生成完成后保存媒体失败）不算中断，按完成处理，保留结果。
      : (node.mediaUrl || node.mediaBlob instanceof Blob)
        ? { ...node, status: 'success', error: '' }
        : { ...node, status: 'failed', error: t('上次生成被中断，请重新生成。') }),
    workshop: musicPending
      ? {
          ...project.workshop!,
          musicStatus: 'failed',
          musicError: t('上次生成被中断，请重新生成。'),
        }
      : project.workshop,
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
        ...(node.framing ? { framing: node.framing } : {}),
        ...(node.cameraMovement ? { cameraMovement: node.cameraMovement } : {}),
        ...(node.dramaAnalysis ? { dramaAnalysis: node.dramaAnalysis } : {}),
        ...(node.analysis ? { analysis: node.analysis } : {}),
        ...(writeAttachments(node.attachments) ? { attachments: writeAttachments(node.attachments) } : {}),
        ...(node.dialogue ? { dialogue: node.dialogue } : {}),
        ...(node.soundNotes ? { soundNotes: node.soundNotes } : {}),
        ...(node.elementIds?.length ? { elementIds: node.elementIds } : {}),
        ...(node.keyframeUrl ? { keyframeUrl: node.keyframeUrl } : {}),
        ...(node.usePreviousFrame !== undefined ? { usePreviousFrame: node.usePreviousFrame } : {}),
        ...(node.videoRemoteId ? { videoRemoteId: node.videoRemoteId } : {}),
        ...(node.keyframeStatus === 'completed' || node.keyframeStatus === 'failed' ? { keyframeStatus: node.keyframeStatus } : {}),
        ...(node.keyframeStatus === 'failed' && node.keyframeError ? { keyframeError: node.keyframeError } : {}),
        ...(node.mediaUrl ? { mediaUrl: node.mediaUrl } : {}),
        settings: { params: node.params },
      },
    })),
    edges: graph.edges.map(edge => ({ id: edge.id, from: edge.from, to: edge.to })),
  };
}

/** 新建画布直接摆好两段分镜和成片。完整视频由多段拼成，不是一次生成。 */
export function createStarterFilmProject(title = ''): FilmCanvasProject {
  const project = createFilmProject(title || t('未命名短片'));
  const video = NODE_SIZE.video;
  const filmSize = NODE_SIZE.film;
  const first = createFilmNode('video', 72, 48);
  const second = createFilmNode('video', 72, first.y + video.height + PLACE_GAP);
  const stackHeight = second.y + video.height - first.y;
  const film = createFilmNode(
    'film',
    first.x + video.width + PLACE_GAP,
    first.y + (stackHeight - filmSize.height) / 2,
  );
  first.title = t('分镜 1');
  second.title = t('分镜 2');
  return {
    ...project,
    nodes: [first, second, film],
    edges: [
      { id: newFilmId('edge'), from: first.id, to: film.id },
      { id: newFilmId('edge'), from: second.id, to: film.id },
    ],
  };
}

export function duplicateFilmProject(project: FilmCanvasProject, title: string): FilmCanvasProject {
  const now = Date.now();
  const cleanTitle = asText(title.trim(), 100) || t('未命名画布');
  return {
    id: newFilmId('film'),
    title: cleanTitle,
    createdAt: now,
    updatedAt: now,
    version: 1,
    nodes: project.nodes.map(node => ({
      ...node,
      params: { ...node.params },
      mediaBlob: undefined,
      keyframeBlob: undefined,
      attachments: node.attachments?.map(item => ({ ...item, mediaBlob: undefined })),
      elementIds: node.elementIds ? [...node.elementIds] : undefined,
      status: node.status === 'running' ? 'idle' : node.status,
      error: node.status === 'running' ? undefined : node.error,
    })),
    edges: project.edges.map(edge => ({ ...edge })),
    workshop: serializeWorkshop(project.workshop),
  };
}

export function newFilmEdgeId(): string {
  return newFilmId('edge');
}

export function canConnectFilm(connection: Pick<Connection, 'source' | 'target'>, edges: Pick<Edge, 'source' | 'target'>[]): boolean {
  const { source, target } = connection;
  if (!source || !target || source === target || edges.length >= FILM_LIMITS.edges) return false;
  return !edges.some(edge => edge.source === source && edge.target === target);
}

export function vacantFilmPosition(
  nodes: Array<Pick<Node, 'position'> & { dimensions?: { width?: number; height?: number }; data?: { kind?: FilmNodeKind } }>,
  anchor?: XYPosition,
  kind: FilmNodeKind = 'image',
): XYPosition {
  const mine = NODE_SIZE[kind];
  const x = anchor?.x ?? 80;
  let y = anchor?.y ?? 60;
  const ordered = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  for (let pass = 0; pass < ordered.length + 1; pass++) {
    const hit = ordered.find(node => {
      const box = NODE_SIZE[node.data?.kind ?? 'text'];
      const width = Math.max(box.width, node.dimensions?.width || 0);
      const height = Math.max(box.height, node.dimensions?.height || 0);
      const clearX = x + mine.width + PLACE_GAP <= node.position.x || node.position.x + width + PLACE_GAP <= x;
      const clearY = y + mine.height + PLACE_GAP <= node.position.y || node.position.y + height + PLACE_GAP <= y;
      return !clearX && !clearY;
    });
    if (!hit) break;
    const box = NODE_SIZE[hit.data?.kind ?? 'text'];
    y = hit.position.y + Math.max(box.height, hit.dimensions?.height || 0) + PLACE_GAP;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function toFlowNodes(nodes: FilmNode[]): Node<FilmNode>[] {
  return nodes.map(node => ({
    id: node.id,
    type: node.kind,
    position: { x: node.x, y: node.y },
    data: { ...node, params: { ...node.params } },
  }));
}

export function toFlowEdges(edges: FilmEdge[]): Edge[] {
  return edges.map(edge => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
  }));
}

export function snapshotFilmGraph(flowNodes: Node<FilmNode>[], flowEdges: Edge[]): FilmGraph {
  return {
    nodes: flowNodes.map(item => {
      const data = item.data;
      const x = Math.min(100000, Math.max(-100000, Math.round(item.position.x)));
      const y = Math.min(100000, Math.max(-100000, Math.round(item.position.y)));
      const mediaUrl = keptFilmMedia(data.mediaUrl);
      return {
        id: item.id,
        kind: data.kind,
        title: asText(data.title, FILM_LIMITS.title) || kindTitle(data.kind),
        x,
        y,
        width: Math.max(data.width || 0, item.dimensions?.width || 0, NODE_SIZE[data.kind].width),
        height: Math.max(data.height || 0, item.dimensions?.height || 0, NODE_SIZE[data.kind].height),
        prompt: asText(data.prompt, FILM_LIMITS.text),
        content: asText(data.content, FILM_LIMITS.text),
        ...(data.framing?.trim() ? { framing: asText(data.framing, FILM_LIMITS.craft) } : {}),
        ...(data.cameraMovement?.trim() ? { cameraMovement: asText(data.cameraMovement, FILM_LIMITS.craft) } : {}),
        ...(data.dramaAnalysis?.trim() ? { dramaAnalysis: asText(data.dramaAnalysis, FILM_LIMITS.drama) } : {}),
        ...(data.analysis?.trim() ? { analysis: asText(data.analysis, FILM_LIMITS.shotAttachmentAnalysis) } : {}),
        ...(writeAttachments(data.attachments) ? { attachments: writeAttachments(data.attachments) } : {}),
        ...(data.dialogue?.trim() ? { dialogue: asText(data.dialogue, FILM_LIMITS.text) } : {}),
        ...(data.soundNotes?.trim() ? { soundNotes: asText(data.soundNotes, FILM_LIMITS.craft) } : {}),
        ...(data.elementIds?.length ? { elementIds: [...new Set(data.elementIds.filter(id => typeof id === 'string' && id))] } : {}),
        ...(keptFilmMedia(data.keyframeUrl) ? { keyframeUrl: keptFilmMedia(data.keyframeUrl) } : {}),
        ...(data.usePreviousFrame !== undefined ? { usePreviousFrame: !!data.usePreviousFrame } : {}),
        ...(typeof data.videoRemoteId === 'string' && data.videoRemoteId ? { videoRemoteId: asText(data.videoRemoteId, 120) } : {}),
        ...(data.keyframeStatus === 'completed' || data.keyframeStatus === 'failed' ? { keyframeStatus: data.keyframeStatus } : {}),
        ...(data.keyframeStatus === 'failed' && data.keyframeError ? { keyframeError: asText(data.keyframeError, 500) } : {}),
        ...(mediaUrl ? { mediaUrl } : {}),
        ...(data.status && data.status !== 'idle' ? { status: data.status } : {}),
        ...(data.error ? { error: asText(data.error, 500) } : {}),
        params: { ...data.params },
      };
    }),
    edges: flowEdges.map(edge => ({
      id: edge.id,
      from: edge.source,
      to: edge.target,
    })),
  };
}
