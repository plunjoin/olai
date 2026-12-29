import { t } from './i18n';
import type { FilmCanvasProject, FilmMediaSource, FilmNode, FilmRef } from './filmCanvas';

/**
 * 短片工坊画布上的项目级管理：角色库、元素、道具、服装、剧情，以及风格锁定。
 * 旧版分镜工坊的风格圣经与元素库迁到这里，供同一页的分镜直接挂接。
 */

export type WorkshopElementKind = 'character' | 'scene' | 'prop' | 'wardrobe' | 'plot';

export interface WorkshopStyleBible {
  /** 角色外观总述（项目级）。 */
  appearance: string;
  /** 服装总述（项目级）。 */
  wardrobe: string;
  /** 美术风格 / 漫剧风格锁定，写入每一镜提示词。 */
  artStyle: string;
  /** 色调。 */
  palette: string;
}

export interface WorkshopElement {
  id: string;
  kind: WorkshopElementKind;
  name: string;
  description: string;
  /** 角色外观（角色库条目）。 */
  appearance?: string;
  /** 服装（角色或服装条目）。 */
  wardrobe?: string;
  /** 参考图句柄，保存时写入；blob 仅本机会话。 */
  referenceUrl?: string;
  referenceBlob?: Blob;
}

export interface FilmWorkshop {
  idea?: string;
  /** 剧情 / 脚本正文，拆分镜时可参考。 */
  script?: string;
  styleBible?: WorkshopStyleBible;
  elements?: WorkshopElement[];
  /** 连续长镜头：按成片顺序生成时用上一镜的 remote id 做 extend_from（仅 task 模式）。 */
  useContinuousShot?: boolean;
  /** 上一镜末帧作本镜参考图（与关键帧/角色参考一并合成到一张参考拼图）。 */
  usePreviousFrame?: boolean;
  musicUrl?: string;
  musicBlob?: Blob;
  musicStatus?: 'idle' | 'pending' | 'completed' | 'failed';
  musicError?: string;
  includeSubtitles?: boolean;
}

export const WORKSHOP_ELEMENT_LABELS: Record<WorkshopElementKind, string> = {
  character: t('角色'),
  scene: t('场景'),
  prop: t('道具'),
  wardrobe: t('服装'),
  plot: t('剧情'),
};

export const WORKSHOP_ELEMENT_KINDS: WorkshopElementKind[] = [
  'character', 'scene', 'prop', 'wardrobe', 'plot',
];

export function emptyStyleBible(): WorkshopStyleBible {
  return { appearance: '', wardrobe: '', artStyle: '', palette: '' };
}

export function emptyWorkshop(): FilmWorkshop {
  return {
    idea: '',
    script: '',
    styleBible: emptyStyleBible(),
    elements: [],
    useContinuousShot: false,
    usePreviousFrame: true,
    includeSubtitles: true,
    musicStatus: 'idle',
  };
}

export function createWorkshopElement(kind: WorkshopElementKind, name = ''): WorkshopElement {
  return {
    id: `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    name: name || WORKSHOP_ELEMENT_LABELS[kind],
    description: '',
    appearance: '',
    wardrobe: '',
  };
}

export function workshopOf(project: FilmCanvasProject | undefined | null): FilmWorkshop {
  if (!project?.workshop) return emptyWorkshop();
  const style = project.workshop.styleBible;
  const result: FilmWorkshop = {
    idea: project.workshop.idea || '',
    script: project.workshop.script || '',
    styleBible: {
      appearance: style?.appearance || '',
      wardrobe: style?.wardrobe || '',
      artStyle: style?.artStyle || '',
      palette: style?.palette || '',
    },
    elements: Array.isArray(project.workshop.elements) ? project.workshop.elements.map(cloneElement) : [],
    useContinuousShot: !!project.workshop.useContinuousShot,
    usePreviousFrame: project.workshop.usePreviousFrame !== false,
    musicUrl: project.workshop.musicUrl,
    musicBlob: project.workshop.musicBlob,
    musicStatus: project.workshop.musicStatus || (project.workshop.musicUrl || project.workshop.musicBlob ? 'completed' : 'idle'),
    musicError: project.workshop.musicError,
    includeSubtitles: project.workshop.includeSubtitles !== false,
  };
  return absorbStyleBibleIntoLibrary(result);
}

/**
 * 旧数据把角色外观 / 服装总述存在风格圣经文本里。现在角色和服装以库条目（卡片 + 设定图）管理，
 * 这里把风格圣经里的外观、服装文字落到角色 / 服装条目上，文字不丢；之后保存时风格圣经这两项清空。
 */
export const STYLE_CHARACTER_ID = 'el-style-appearance';
export const STYLE_WARDROBE_ID = 'el-style-wardrobe';

function mergeText(existing: string | undefined, incoming: string): string {
  const base = (existing || '').trim();
  if (!base) return incoming;
  if (base.includes(incoming)) return base;
  return `${base}\n${incoming}`;
}

export function absorbStyleBibleIntoLibrary(workshop: FilmWorkshop): FilmWorkshop {
  const style = { ...emptyStyleBible(), ...(workshop.styleBible || {}) };
  const appearance = (style.appearance || '').trim();
  const wardrobe = (style.wardrobe || '').trim();
  if (!appearance && !wardrobe) return workshop;
  const elements = (workshop.elements || []).map(cloneElement);

  if (appearance) {
    const chars = elements.filter(el => el.kind === 'character');
    const covered = chars.some(el => (el.appearance || '').includes(appearance) || (el.description || '').includes(appearance));
    if (!covered) {
      if (chars.length === 1 && !(chars[0].appearance || '').trim()) {
        chars[0].appearance = appearance;
      } else {
        const slot = elements.find(el => el.id === STYLE_CHARACTER_ID && el.kind === 'character');
        if (slot) slot.appearance = mergeText(slot.appearance, appearance);
        else {
          const el = createWorkshopElement('character', t('角色设定'));
          el.id = STYLE_CHARACTER_ID;
          el.appearance = appearance;
          elements.push(el);
        }
      }
    }
    style.appearance = '';
  }

  if (wardrobe) {
    const clothes = elements.filter(el => el.kind === 'wardrobe');
    const covered = clothes.some(el => (el.wardrobe || '').includes(wardrobe) || (el.description || '').includes(wardrobe) || (el.appearance || '').includes(wardrobe))
      || elements.some(el => el.kind === 'character' && (el.wardrobe || '').includes(wardrobe));
    if (!covered) {
      if (clothes.length === 1 && !(clothes[0].wardrobe || '').trim()) {
        clothes[0].wardrobe = wardrobe;
      } else {
        const slot = elements.find(el => el.id === STYLE_WARDROBE_ID && el.kind === 'wardrobe');
        if (slot) slot.wardrobe = mergeText(slot.wardrobe, wardrobe);
        else {
          const el = createWorkshopElement('wardrobe', t('服装设定'));
          el.id = STYLE_WARDROBE_ID;
          el.wardrobe = wardrobe;
          elements.push(el);
        }
      }
    }
    style.wardrobe = '';
  }

  return { ...workshop, styleBible: style, elements };
}

function joinUnique(values: Array<string | undefined>, limit: number): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = (value || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return [...out.join('；')].slice(0, limit).join('');
}

/** 角色 / 服装条目上的设定汇总，供仍读取风格圣经外观、服装的接口（关键帧、分镜清单、配乐）使用。 */
export function libraryAppearanceText(workshop: FilmWorkshop | undefined): string {
  const absorbed = workshop ? absorbStyleBibleIntoLibrary(workshop) : undefined;
  return joinUnique([
    absorbed?.styleBible?.appearance,
    ...(absorbed?.elements || []).filter(el => el.kind === 'character').map(el => {
      const look = (el.appearance || '').trim();
      if (!look) return '';
      return el.name?.trim() ? `${el.name.trim()}：${look}` : look;
    }),
  ], 2000);
}

export function libraryWardrobeText(workshop: FilmWorkshop | undefined): string {
  const absorbed = workshop ? absorbStyleBibleIntoLibrary(workshop) : undefined;
  return joinUnique([
    absorbed?.styleBible?.wardrobe,
    ...(absorbed?.elements || []).filter(el => el.kind === 'wardrobe').map(el => {
      const wear = (el.wardrobe || el.description || '').trim();
      if (!wear) return '';
      return el.name?.trim() ? `${el.name.trim()}：${wear}` : wear;
    }),
    ...(absorbed?.elements || []).filter(el => el.kind === 'character').map(el => (el.wardrobe || '').trim()),
  ], 2000);
}

/** 角色 / 服装 / 场景 / 道具设定图的生成提示词。 */
export function elementSheetPrompt(el: WorkshopElement, workshop: FilmWorkshop | undefined, hasReference: boolean): string {
  const style = workshop?.styleBible;
  const lines: string[] = [];
  if (el.kind === 'character') {
    lines.push('角色设定图：同一角色的全身正面、侧面、背面三视图，外加一张面部特写，排列在干净的浅色背景上。');
  } else if (el.kind === 'wardrobe') {
    lines.push('服装设定图：整套服装的正面与背面展示，可附面料与配饰细节，干净的浅色背景，不出现文字。');
  } else if (el.kind === 'scene') {
    lines.push('场景设定图：展示该场景的整体空间、光线与氛围，画面中不要出现人物。');
  } else {
    lines.push('道具设定图：单个道具居中展示，干净的浅色背景，细节清晰。');
  }
  lines.push(`名称：${el.name || WORKSHOP_ELEMENT_LABELS[el.kind]}`);
  if (el.appearance?.trim()) lines.push(`外观：${el.appearance.trim()}`);
  if (el.wardrobe?.trim()) lines.push(`服装：${el.wardrobe.trim()}`);
  if (el.description?.trim()) lines.push(`描述：${el.description.trim()}`);
  if (el.kind === 'character') {
    const wear = libraryWardrobeText(workshop);
    if (wear && !(el.wardrobe || '').trim()) lines.push(`服装参考：${wear}`);
  }
  if (style?.artStyle?.trim()) lines.push(`美术风格（必须遵守）：${style.artStyle.trim()}`);
  if (style?.palette?.trim()) lines.push(`色调：${style.palette.trim()}`);
  if (hasReference) lines.push('以参考图中的角色 / 物体为准，保持外观、服装、配色一致。');
  lines.push('画面中不要出现文字、标注、水印或边框。');
  return lines.join('\n');
}

function cloneElement(el: WorkshopElement): WorkshopElement {
  return {
    id: el.id,
    kind: el.kind,
    name: el.name || '',
    description: el.description || '',
    ...(el.appearance ? { appearance: el.appearance } : {}),
    ...(el.wardrobe ? { wardrobe: el.wardrobe } : {}),
    ...(el.referenceUrl ? { referenceUrl: el.referenceUrl } : {}),
    ...(el.referenceBlob ? { referenceBlob: el.referenceBlob } : {}),
  };
}

/** 持久化时丢掉 Blob，只留可写进记录的字段。 */
export function serializeWorkshop(workshop: FilmWorkshop | undefined): FilmWorkshop | undefined {
  if (!workshop) return undefined;
  const style = workshop.styleBible;
  const hasStyle = style && (style.appearance || style.wardrobe || style.artStyle || style.palette);
  const elements = (workshop.elements || [])
    .map(el => ({
      id: el.id,
      kind: el.kind,
      name: el.name || '',
      description: el.description || '',
      ...(el.appearance ? { appearance: el.appearance } : {}),
      ...(el.wardrobe ? { wardrobe: el.wardrobe } : {}),
      ...(el.referenceUrl ? { referenceUrl: el.referenceUrl } : {}),
    }))
    .filter(el => el.id && WORKSHOP_ELEMENT_KINDS.includes(el.kind));
  const out: FilmWorkshop = {
    idea: workshop.idea || '',
    script: workshop.script || '',
    ...(hasStyle ? { styleBible: { ...emptyStyleBible(), ...style } } : {}),
    elements,
    useContinuousShot: !!workshop.useContinuousShot,
    usePreviousFrame: workshop.usePreviousFrame !== false,
    includeSubtitles: workshop.includeSubtitles !== false,
    ...(workshop.musicUrl ? { musicUrl: workshop.musicUrl } : {}),
    ...(workshop.musicStatus && workshop.musicStatus !== 'idle' ? { musicStatus: workshop.musicStatus } : {}),
    ...(workshop.musicError ? { musicError: workshop.musicError } : {}),
  };
  return out;
}

export function readWorkshop(raw: unknown): FilmWorkshop | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const styleRaw = source.styleBible && typeof source.styleBible === 'object'
    ? source.styleBible as Record<string, unknown>
    : undefined;
  const elementsRaw = Array.isArray(source.elements) ? source.elements : [];
  const elements: WorkshopElement[] = [];
  for (const item of elementsRaw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const kind = row.kind;
    if (kind !== 'character' && kind !== 'scene' && kind !== 'prop' && kind !== 'wardrobe' && kind !== 'plot') continue;
    const id = typeof row.id === 'string' && row.id ? row.id : `el-${elements.length + 1}`;
    const referenceUrl = typeof row.referenceUrl === 'string' && /^\/api\/media\//.test(row.referenceUrl.trim())
      ? row.referenceUrl.trim()
      : (typeof row.referenceUrl === 'string' && /^https?:\/\//i.test(row.referenceUrl.trim()) && !/[\s?#]/.test(row.referenceUrl.trim())
        ? row.referenceUrl.trim()
        : undefined);
    elements.push({
      id,
      kind,
      name: typeof row.name === 'string' ? [...row.name].slice(0, 80).join('') : WORKSHOP_ELEMENT_LABELS[kind],
      description: typeof row.description === 'string' ? [...row.description].slice(0, 2000).join('') : '',
      ...(typeof row.appearance === 'string' && row.appearance ? { appearance: [...row.appearance].slice(0, 2000).join('') } : {}),
      ...(typeof row.wardrobe === 'string' && row.wardrobe ? { wardrobe: [...row.wardrobe].slice(0, 2000).join('') } : {}),
      ...(referenceUrl ? { referenceUrl } : {}),
    });
  }
  const styleBible = styleRaw ? {
    appearance: typeof styleRaw.appearance === 'string' ? [...styleRaw.appearance].slice(0, 2000).join('') : '',
    wardrobe: typeof styleRaw.wardrobe === 'string' ? [...styleRaw.wardrobe].slice(0, 2000).join('') : '',
    artStyle: typeof styleRaw.artStyle === 'string' ? [...styleRaw.artStyle].slice(0, 2000).join('') : '',
    palette: typeof styleRaw.palette === 'string' ? [...styleRaw.palette].slice(0, 1000).join('') : '',
  } : undefined;
  return {
    idea: typeof source.idea === 'string' ? [...source.idea].slice(0, 2000).join('') : '',
    script: typeof source.script === 'string' ? [...source.script].slice(0, 8000).join('') : '',
    ...(styleBible ? { styleBible } : {}),
    elements,
    useContinuousShot: !!source.useContinuousShot,
    usePreviousFrame: source.usePreviousFrame !== false,
    includeSubtitles: source.includeSubtitles !== false,
    ...(typeof source.musicUrl === 'string' && source.musicUrl ? { musicUrl: source.musicUrl } : {}),
    ...(source.musicStatus === 'pending' || source.musicStatus === 'completed' || source.musicStatus === 'failed'
      ? { musicStatus: source.musicStatus }
      : {}),
    ...(typeof source.musicError === 'string' && source.musicError ? { musicError: source.musicError } : {}),
  };
}

export function shotElements(workshop: FilmWorkshop | undefined, elementIds: string[] | undefined): WorkshopElement[] {
  if (!workshop?.elements?.length || !elementIds?.length) return [];
  const wanted = new Set(elementIds);
  return workshop.elements.filter(el => wanted.has(el.id));
}

/** 连戏锁 + 本镜挂接：只写全片风格，以及本镜挂上的角色/场景/道具/服装/剧情。不要把库里所有角色都写进每一镜。 */
export function workshopPromptLines(workshop: FilmWorkshop | undefined, elementIds?: string[]): string[] {
  const lines: string[] = [];
  workshop = workshop ? absorbStyleBibleIntoLibrary(workshop) : workshop;
  const style = workshop?.styleBible;
  if (style?.artStyle?.trim()) {
    lines.push(t('连戏锁·美术风格（全片不变）：{value}', { value: style.artStyle.trim() }));
  }
  if (style?.palette?.trim()) {
    lines.push(t('连戏锁·色调（全片不变）：{value}', { value: style.palette.trim() }));
  }
  const mounted = shotElements(workshop, elementIds);
  if (!mounted.length) return lines;
  lines.push(t('连戏锁·本镜出场（外观跨镜保持不变）：'));
  for (const el of mounted) {
    const parts = [`${WORKSHOP_ELEMENT_LABELS[el.kind]}「${el.name || WORKSHOP_ELEMENT_LABELS[el.kind]}」`];
    if (el.appearance?.trim()) parts.push(t('外观锁定：{value}', { value: el.appearance.trim() }));
    if (el.wardrobe?.trim()) parts.push(t('服装锁定：{value}', { value: el.wardrobe.trim() }));
    if (el.description?.trim()) parts.push(el.description.trim());
    lines.push(parts.join('；'));
  }
  return lines;
}

export function shotDialogueLines(node: FilmNode): string[] {
  const lines: string[] = [];
  if (node.dialogue?.trim()) lines.push(t('对白 / 旁白：{value}', { value: node.dialogue.trim() }));
  if (node.soundNotes?.trim()) lines.push(t('音效备注：{value}', { value: node.soundNotes.trim() }));
  return lines;
}

/**
 * 视频接口只能收 1 张参考图。
 * 连续动作（默认用上一镜末帧）：上一镜真实末帧单独作为起始画面，不与关键帧/设定图拼图。
 * 普通硬切（关掉上一镜末帧）：不继承上一镜构图，按 关键帧 → 设定图 → 挂载图 收集；多张时才合成拼图。
 * 连续长镜头且上一镜有远程任务 id 时走续写，不再传图。
 */
export type FrameLayerKind = 'keyframe' | 'previous-frame' | 'element' | 'attachment';

export type FrameLayer = {
  kind: FrameLayerKind;
  frame: FilmMediaSource;
  label: string;
  /** 上一镜视频需抽末帧再入拼图。 */
  captureLastFrame?: boolean;
};

export type FramePick =
  | { kind: 'keyframe'; frame: FilmMediaSource; note: string }
  | { kind: 'previous-frame'; frame: FilmMediaSource; note: string }
  | { kind: 'element'; frame: FilmMediaSource; note: string }
  | { kind: 'attachment'; frame: FilmMediaSource; note: string }
  | { kind: 'extend'; note: string }
  | { kind: 'none'; note?: string };

const MAX_ELEMENT_REF_LAYERS = 3;

export function collectVideoFrameLayers(options: {
  node: FilmNode;
  workshop?: FilmWorkshop;
  attachedImages: FilmMediaSource[];
  edgeImages: FilmMediaSource[];
  previousShot?: FilmNode | null;
  videoMode: 'chat' | 'task';
  extendFrom?: string;
  /**
   * 连续动作衔接策略：
   * - continue-action（默认，用上一镜末帧）：末帧单独作为起始画面，不与关键帧/设定图拼成带字拼图
   * - hard-cut：不继承上一镜构图，只用本镜关键帧/设定图/挂载图
   */
  continuityIntent?: 'continue-action' | 'hard-cut';
}): { extend?: boolean; layers: FrameLayer[]; note: string; startAlone?: boolean } {
  const { node, workshop, attachedImages, edgeImages, previousShot, videoMode, extendFrom } = options;
  if (extendFrom && videoMode === 'task') {
    return { extend: true, layers: [], note: t('连续长镜头：沿用上一镜视频任务，不再另传参考图。') };
  }

  const intent = options.continuityIntent
    ?? (node.usePreviousFrame === false
      ? 'hard-cut'
      : (node.usePreviousFrame === true || workshop?.usePreviousFrame !== false)
        ? 'continue-action'
        : 'hard-cut');

  // 连续动作：上一镜真实末帧单独作为下一镜起始画面（参考 LocalMiniDrama 尾帧衔接）。
  // 角色/设定写进提示词，不再和末帧拼成带文字标签的拼图。
  if (intent === 'continue-action' && previousShot && (previousShot.mediaUrl || previousShot.mediaBlob)) {
    return {
      layers: [{
        kind: 'previous-frame',
        frame: {
          mediaUrl: previousShot.mediaUrl,
          mediaBlob: previousShot.mediaBlob,
          title: previousShot.title || t('上一镜'),
        },
        label: t('上一镜末帧'),
        captureLastFrame: true,
      }],
      startAlone: true,
      note: t('本镜使用上一镜真实末帧作为起始画面（连续动作衔接；角色与设定已写入提示词，不再拼成参考拼图）。'),
    };
  }

  const layers: FrameLayer[] = [];
  if (node.keyframeUrl || node.keyframeBlob) {
    layers.push({
      kind: 'keyframe',
      frame: { mediaUrl: node.keyframeUrl, mediaBlob: node.keyframeBlob, title: t('关键帧') },
      label: t('关键帧'),
    });
  }
  // 硬切：不加入上一镜末帧，避免强行继承上一镜构图。
  const linked = shotElements(workshop, node.elementIds).filter(el => el.referenceUrl || el.referenceBlob);
  for (const el of linked.slice(0, MAX_ELEMENT_REF_LAYERS)) {
    layers.push({
      kind: 'element',
      frame: { mediaUrl: el.referenceUrl, mediaBlob: el.referenceBlob, title: el.name },
      label: el.name || t('角色参考'),
    });
  }
  for (const item of attachedImages) {
    if (!item.mediaUrl && !item.mediaBlob) continue;
    layers.push({ kind: 'attachment', frame: item, label: item.title || t('挂载参考图') });
  }
  for (const item of edgeImages) {
    if (!item.mediaUrl && !item.mediaBlob) continue;
    layers.push({ kind: 'attachment', frame: item, label: item.title || t('连线参考图') });
  }
  if (layers.length === 0) return { layers: [], note: '' };
  if (layers.length === 1) {
    const only = layers[0];
    if (only.kind === 'keyframe') return { layers, note: t('本镜使用关键帧作为参考图。') };
    if (only.kind === 'element') return { layers, note: t('本镜使用角色/元素参考图。') };
    return { layers, note: t('本镜使用挂载参考图。') };
  }
  const order = layers.map(layer => layer.label).join(' → ');
  return {
    layers,
    note: t('本镜把多张参考合成一张拼图再传给视频（顺序：{order}）。', { order }),
  };
}

/** 兼容旧测试：返回拼图层的第一项（或 extend）。新逻辑请用 collectVideoFrameLayers。 */
export function pickVideoFrame(options: {
  node: FilmNode;
  workshop?: FilmWorkshop;
  attachedImages: FilmMediaSource[];
  edgeImages: FilmMediaSource[];
  previousShot?: FilmNode | null;
  videoMode: 'chat' | 'task';
  extendFrom?: string;
}): FramePick {
  const collected = collectVideoFrameLayers(options);
  if (collected.extend) return { kind: 'extend', note: collected.note };
  const first = collected.layers[0];
  if (!first) return { kind: 'none' };
  if (first.kind === 'keyframe') return { kind: 'keyframe', frame: first.frame, note: collected.note };
  if (first.kind === 'previous-frame') return { kind: 'previous-frame', frame: first.frame, note: collected.note };
  if (first.kind === 'element') return { kind: 'element', frame: first.frame, note: collected.note };
  return { kind: 'attachment', frame: first.frame, note: collected.note };
}

/** 把多张参考图拼成一张 JPEG，供只能收 1 张参考图的视频接口使用。 */
export async function composeReferenceSheet(
  layers: Array<{ blob: Blob; label: string }>,
  signal?: AbortSignal,
): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error(t('参考拼图需要浏览器环境。'));
  if (!layers.length) throw new Error(t('没有可合成的参考图。'));
  if (layers.length === 1) return layers[0].blob;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const bitmaps = await Promise.all(layers.map(async layer => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const bitmap = await createImageBitmap(layer.blob);
    return { bitmap, label: layer.label };
  }));
  try {
    const cols = Math.min(2, bitmaps.length);
    const rows = Math.ceil(bitmaps.length / cols);
    const cell = 768;
    const labelH = 56;
    const canvas = document.createElement('canvas');
    canvas.width = cols * cell;
    canvas.height = rows * (cell + labelH);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('无法创建参考拼图画布。'));
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    bitmaps.forEach((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = col * cell;
      const y = row * (cell + labelH);
      const { bitmap } = item;
      const scale = Math.min(cell / bitmap.width, cell / bitmap.height);
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const dx = x + Math.round((cell - w) / 2);
      const dy = y + Math.round((cell - h) / 2);
      ctx.fillStyle = '#1a1d24';
      ctx.fillRect(x, y, cell, cell);
      ctx.drawImage(bitmap, dx, dy, w, h);
      ctx.fillStyle = '#f4f4f5';
      ctx.font = '600 28px system-ui, sans-serif';
      ctx.fillText(item.label.slice(0, 24), x + 16, y + cell + 38, cell - 32);
    });
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => (value ? resolve(value) : reject(new Error(t('参考拼图编码失败。')))), 'image/jpeg', 0.92);
    });
    return blob;
  } finally {
    for (const item of bitmaps) item.bitmap.close();
  }
}

/** 从视频 Blob 抽最后一帧成 JPEG，供下一镜作参考图。 */
export async function captureVideoLastFrame(source: Blob | string, signal?: AbortSignal): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error(t('抽帧需要浏览器环境。'));
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const revoke = typeof source !== 'string';
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error(t('无法读取上一镜视频。')));
      video.onloadedmetadata = () => resolve();
      video.onerror = fail;
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const target = Math.max(0, (Number.isFinite(video.duration) ? video.duration : 0) - 0.05);
    if (target > 0) {
      video.currentTime = target;
      await new Promise<void>((resolve, reject) => {
        video.onseeked = () => resolve();
        video.onerror = () => reject(new Error(t('无法读取上一镜视频。')));
      });
    } else {
      await video.play().catch(() => {});
      video.pause();
    }
    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('无法创建视频画布。'));
    ctx.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => (result ? resolve(result) : reject(new Error(t('封面编码失败。')))), 'image/jpeg', 0.92);
    });
    return blob;
  } finally {
    video.src = '';
    if (revoke) URL.revokeObjectURL(url);
  }
}

/** 成片故事文案：优先剧情脚本，否则成片节点上的一句话。 */
export function filmPlotText(project: FilmCanvasProject | undefined, filmNode: FilmNode): string {
  const script = project?.workshop?.script?.trim();
  if (script) return script;
  const idea = project?.workshop?.idea?.trim();
  if (idea) return idea;
  return filmNode.content.trim();
}

/** 后端 workflow-* 只认 character / scene / prop。服装并入道具，剧情并入场景，外观与服装写进描述。 */
export interface WorkflowApiElement {
  id: string;
  kind: 'character' | 'scene' | 'prop';
  name: string;
  description: string;
}

export function workshopElementsForApi(elements: WorkshopElement[] | undefined): WorkflowApiElement[] {
  return (elements || []).slice(0, 100).map(el => {
    const kind: WorkflowApiElement['kind'] = el.kind === 'character' ? 'character'
      : el.kind === 'scene' || el.kind === 'plot' ? 'scene'
      : 'prop';
    const parts: string[] = [];
    if (el.kind === 'wardrobe') parts.push(t('服装'));
    if (el.kind === 'plot') parts.push(t('剧情'));
    if (el.description?.trim()) parts.push(el.description.trim());
    if (el.appearance?.trim()) parts.push(t('外观：{value}', { value: el.appearance.trim() }));
    if (el.wardrobe?.trim()) parts.push(t('服装：{value}', { value: el.wardrobe.trim() }));
    return {
      id: el.id.slice(0, 100),
      kind,
      name: ([...el.name].slice(0, 200).join('') || WORKSHOP_ELEMENT_LABELS[el.kind]),
      description: [...parts.join('；')].slice(0, 5000).join(''),
    };
  });
}

export function workshopStyleForApi(workshop: FilmWorkshop | undefined): WorkshopStyleBible {
  const style = workshop?.styleBible;
  return {
    // 外观 / 服装已落到角色库、服装库条目上，这里从条目汇总，接口仍拿到全片角色设定。
    appearance: libraryAppearanceText(workshop),
    wardrobe: libraryWardrobeText(workshop),
    artStyle: style?.artStyle || '',
    palette: style?.palette || '',
  };
}

function jsonBlock(text: string, open: '{' | '['): unknown {
  const pattern = open === '{' ? /\{[\s\S]*\}/ : /\[[\s\S]*\]/;
  const match = text.match(pattern);
  return JSON.parse(match ? match[0] : text);
}

export interface WorkshopScriptResult {
  title: string;
  script: string;
  styleBible: WorkshopStyleBible;
}

/** 解析旧版 workflow-script 的编剧输出：脚本 + 风格圣经。 */
export function parseWorkshopScript(content: string): WorkshopScriptResult {
  let data: Record<string, unknown>;
  try {
    const parsed = jsonBlock(content, '{');
    if (!parsed || typeof parsed !== 'object') throw new Error();
    data = parsed as Record<string, unknown>;
  } catch { throw new Error(t('编剧输出的 JSON 格式无效')); }
  const script = typeof data.script === 'string' ? data.script.trim() : '';
  const style = data.styleBible && typeof data.styleBible === 'object' ? data.styleBible as Record<string, unknown> : null;
  if (!script || !style) throw new Error(t('脚本或风格圣经缺失'));
  const field = (key: string) => typeof style[key] === 'string' ? (style[key] as string).trim() : '';
  return {
    title: typeof data.title === 'string' ? data.title.trim().slice(0, 100) : '',
    script,
    styleBible: { appearance: field('appearance'), wardrobe: field('wardrobe'), artStyle: field('artStyle'), palette: field('palette') },
  };
}

export interface WorkshopShotListItem {
  seconds: number;
  prompt: string;
  framing: string;
  cameraMovement: string;
  dialogue: string;
  soundNotes: string;
  elementIds: string[];
}

/** 解析旧版 workflow-shots 的导演输出，保留对白、音效、景别、运镜和元素关联。 */
export function parseWorkshopShotList(
  content: string,
  elements: WorkshopElement[] | undefined,
  bounds: { min: number; max: number },
): WorkshopShotListItem[] {
  let data: unknown;
  try { data = jsonBlock(content, '['); } catch { throw new Error(t('导演输出的 JSON 格式无效')); }
  if (!Array.isArray(data) || !data.length) throw new Error(t('镜头列表不能为空'));
  const known = new Set((elements || []).map(el => el.id));
  const shots: WorkshopShotListItem[] = [];
  data.forEach((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(t('镜头 {number} 格式无效', { number: index + 1 }));
    const row = item as Record<string, unknown>;
    const duration = Number(row.duration ?? row.seconds);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 30) {
      throw new Error(t('镜头 {number} 的时长必须在 0-30 秒之间', { number: index + 1 }));
    }
    const scene = typeof row.sceneDescription === 'string' ? row.sceneDescription.trim()
      : typeof row.prompt === 'string' ? row.prompt.trim() : '';
    if (!scene) throw new Error(t('镜头 {number} 缺少场景描述', { number: index + 1 }));
    const str = (key: string) => typeof row[key] === 'string' ? (row[key] as string).trim() : '';
    shots.push({
      seconds: Math.min(bounds.max, Math.max(bounds.min, Math.round(duration))),
      prompt: scene.slice(0, 8000),
      framing: (str('framing') || '中景').slice(0, 200),
      cameraMovement: (str('cameraMovement') || '固定').slice(0, 200),
      dialogue: str('dialogue').slice(0, 8000),
      soundNotes: str('soundNotes').slice(0, 200),
      elementIds: Array.isArray(row.elementIds)
        ? [...new Set(row.elementIds.filter((id): id is string => typeof id === 'string' && known.has(id)))]
        : [],
    });
  });
  return shots;
}

/** 把画布分镜整理成旧版 workflow-keyframe / workflow-video 需要的 shot 结构。 */
export function workshopShotPayload(node: FilmNode, number: number) {
  return {
    id: node.id.slice(0, 100),
    number: Math.max(1, number),
    duration: Math.min(30, Math.max(1, node.params.duration ?? 4)),
    sceneDescription: [...(node.prompt.trim() || node.title)].slice(0, 10000).join(''),
    framing: (node.framing?.trim() || '中景').slice(0, 1000),
    cameraMovement: (node.cameraMovement?.trim() || '固定').slice(0, 1000),
    elementIds: [...(node.elementIds || [])],
  };
}
