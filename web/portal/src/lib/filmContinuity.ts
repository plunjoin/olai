import { t } from './i18n';
import type { FilmNode } from './filmCanvas';
import {
  shotElements,
  WORKSHOP_ELEMENT_LABELS,
  type FilmWorkshop,
  type WorkshopElement,
} from './filmWorkshop';

/**
 * 漫剧连戏辅助：对照 Drama Skills 的连戏锁、尾帧衔接、时长核对与成片检查。
 * 只提供可单测的纯逻辑；真正抽帧、上传仍由 VideoCanvas 完成。
 */

/** 成片目标总时长上限（秒）。五分钟漫剧需要至少 300。 */
export const FILM_TARGET_SECONDS_MAX = 300;
export const FILM_TARGET_SECONDS_MIN = 6;

/** 分镜时长加总与目标的允许偏差（秒）。 */
export const FILM_DURATION_TOLERANCE = 3;

export type ContinuityIntent = 'continue-action' | 'hard-cut';

/** 本镜是否按连续动作衔接上一镜（用真实末帧作起始画面）。 */
export function shotContinuityIntent(node: FilmNode, workshop?: FilmWorkshop): ContinuityIntent {
  if (node.usePreviousFrame === false) return 'hard-cut';
  if (node.usePreviousFrame === true) return 'continue-action';
  return workshop?.usePreviousFrame === false ? 'hard-cut' : 'continue-action';
}

/**
 * 连戏锁：只写本镜挂上的角色 / 服装 / 场景 / 道具外观，
 * 外加全片美术风格与色调。不要把库里所有角色都写进每一镜。
 */
export function continuityLockLines(workshop: FilmWorkshop | undefined, elementIds?: string[]): string[] {
  const lines: string[] = [];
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
    lines.push(formatMountedLock(el));
  }
  return lines;
}

function formatMountedLock(el: WorkshopElement): string {
  const parts = [`${WORKSHOP_ELEMENT_LABELS[el.kind]}「${el.name || WORKSHOP_ELEMENT_LABELS[el.kind]}」`];
  if (el.appearance?.trim()) parts.push(t('外观锁定：{value}', { value: el.appearance.trim() }));
  if (el.wardrobe?.trim()) parts.push(t('服装锁定：{value}', { value: el.wardrobe.trim() }));
  if (el.description?.trim()) parts.push(el.description.trim());
  return parts.join('；');
}

/**
 * 视角与地点连续：把上一镜的景别 / 地点线索带进本镜提示，
 * 避免第一人称突然跳到第三人称、或地点无过渡跳变。
 */
export function shotBridgeLines(previous: FilmNode | undefined | null, current: FilmNode): string[] {
  if (!previous) return [];
  const lines: string[] = [];
  const prevFraming = (previous.framing || '').trim();
  const curFraming = (current.framing || '').trim();
  if (prevFraming) {
    lines.push(t('上一镜视角：{value}。本镜须保持同一人称与机位逻辑；若改视角，提示词里写明切换原因。', { value: prevFraming }));
  }
  if (prevFraming && curFraming && povConflict(prevFraming, curFraming)) {
    lines.push(t('警告：上一镜像是{prev}，本镜写成了{curr}。连续动作不要突然换人称；硬切请关掉「用上一镜末帧」。', {
      prev: prevFraming,
      curr: curFraming,
    }));
  }
  const prevPlace = extractPlaceHint(previous);
  const curPlace = extractPlaceHint(current);
  if (prevPlace) {
    lines.push(t('上一镜地点线索：{value}。连续动作应仍在同一空间，换场须在提示词里交代过渡。', { value: prevPlace }));
  }
  if (prevPlace && curPlace && prevPlace !== curPlace && shotContinuityIntent(current) === 'continue-action') {
    lines.push(t('警告：上一镜地点像是「{prev}」，本镜像是「{curr}」。连续动作不要无过渡换场。', {
      prev: prevPlace,
      curr: curPlace,
    }));
  }
  return lines;
}

function povConflict(prev: string, curr: string): boolean {
  const a = classifyPov(prev);
  const b = classifyPov(curr);
  return !!a && !!b && a !== b;
}

function classifyPov(text: string): 'first' | 'third' | '' {
  const s = text.toLowerCase();
  if (/第一人称|主观|pov|fps|自己的手|眼前/.test(s)) return 'first';
  if (/第三人称|过肩|全景|远景|俯拍|侧面|正面|中景|特写/.test(s) && !/第一人称|主观|pov/.test(s)) return 'third';
  return '';
}

function extractPlaceHint(node: FilmNode): string {
  const blob = [node.framing, node.prompt, node.title].filter(Boolean).join(' ');
  const m = blob.match(/(?:在|于|来到|走进|回到|位于)([^，。；\n]{2,16}?)(?:里|中|上|旁|边|前|后)?(?=[，。；\s]|$)/);
  if (m) return m[1].trim();
  // 常见地点词粗提
  const place = blob.match(/(石桥|山洞|洞口|洞府|天宫|云端|路边|客栈|殿内|宫殿|荒野|树林|河边|街巷|卧室|厨房|战场)[^，。；\s]{0,6}/);
  return place ? place[0].trim() : '';
}

export type LibraryGate = {
  /** 默认应拦住。 */
  block: boolean;
  /** 缺什么，给中文提示。 */
  message: string;
  /** 缺角色挂接。 */
  missingCharacter: boolean;
  /** 缺场景挂接。 */
  missingScene: boolean;
  /** 已挂但没有设定图。 */
  missingSheets: string[];
};

/**
 * 生成前检查：人物和场景都应挂库，且有设定图。
 * 默认 block=true；调用方可弹窗后允许继续。
 */
export function shotLibraryGate(node: FilmNode, workshop: FilmWorkshop | undefined): LibraryGate {
  const mounted = shotElements(workshop, node.elementIds);
  const characters = mounted.filter(el => el.kind === 'character');
  const scenes = mounted.filter(el => el.kind === 'scene');
  const missingCharacter = characters.length === 0;
  const missingScene = scenes.length === 0;
  const missingSheets = mounted
    .filter(el => (el.kind === 'character' || el.kind === 'scene' || el.kind === 'wardrobe' || el.kind === 'prop')
      && !(el.referenceUrl || el.referenceBlob))
    .map(el => el.name || WORKSHOP_ELEMENT_LABELS[el.kind]);

  const parts: string[] = [];
  if (missingCharacter) parts.push(t('还没挂角色库里的角色'));
  if (missingScene) parts.push(t('还没挂场景库里的场景'));
  if (missingSheets.length) {
    parts.push(t('这些条目还没有设定图：{names}', { names: missingSheets.join('、') }));
  }
  if (!parts.length) {
    return { block: false, message: '', missingCharacter: false, missingScene: false, missingSheets: [] };
  }
  return {
    block: true,
    message: t('生成前请先完善库挂接：{detail}。先去左边角色库创建并生成设定图，再挂到本镜。', { detail: parts.join('；') }),
    missingCharacter,
    missingScene,
    missingSheets,
  };
}

export type DurationCheck = {
  plannedSeconds: number;
  targetSeconds: number;
  delta: number;
  ok: boolean;
  message: string;
};

/** 拆分镜后核对各镜时长加总是否接近目标。 */
export function checkShotDurationSum(
  shots: Array<{ params?: { duration?: number } }>,
  targetSeconds: number,
  tolerance = FILM_DURATION_TOLERANCE,
): DurationCheck {
  const plannedSeconds = shots.reduce((sum, shot) => sum + (shot.params?.duration ?? 4), 0);
  const target = Math.max(FILM_TARGET_SECONDS_MIN, Math.min(FILM_TARGET_SECONDS_MAX, Math.round(targetSeconds) || 16));
  const delta = plannedSeconds - target;
  const ok = Math.abs(delta) <= tolerance;
  let message = '';
  if (!ok && delta < 0) {
    message = t('分镜总时长 {planned} 秒，比目标 {target} 秒少 {gap} 秒。请再补几镜或加长单镜。', {
      planned: plannedSeconds,
      target,
      gap: Math.abs(delta),
    });
  } else if (!ok) {
    message = t('分镜总时长 {planned} 秒，比目标 {target} 秒多 {gap} 秒。可删减或缩短单镜。', {
      planned: plannedSeconds,
      target,
      gap: delta,
    });
  } else {
    message = t('分镜总时长 {planned} 秒，与目标 {target} 秒相差 {gap} 秒，在允许范围内。', {
      planned: plannedSeconds,
      target,
      gap: Math.abs(delta),
    });
  }
  return { plannedSeconds, targetSeconds: target, delta, ok, message };
}

/** 合成后核对成片实测时长。 */
export function checkAssembledDuration(
  actualSeconds: number,
  targetSeconds: number,
  tolerance = FILM_DURATION_TOLERANCE,
): DurationCheck {
  const target = Math.max(FILM_TARGET_SECONDS_MIN, Math.min(FILM_TARGET_SECONDS_MAX, Math.round(targetSeconds) || 16));
  const planned = Math.round(actualSeconds * 10) / 10;
  const delta = planned - target;
  const ok = Math.abs(delta) <= tolerance;
  const message = ok
    ? t('成片时长约 {planned} 秒，与目标 {target} 秒接近。', { planned, target })
    : t('成片时长约 {planned} 秒，与目标 {target} 秒相差 {gap} 秒。可重做偏短或偏长的分镜后再合成。', {
      planned,
      target,
      gap: Math.abs(Math.round(delta)),
    });
  return { plannedSeconds: planned, targetSeconds: target, delta, ok, message };
}

/**
 * 编剧结构：脚本是否大致覆盖起因、经过、结果。
 * 用关键词粗检；拆分镜后也可对分镜文案再跑一遍。
 */
export function storyBeatCoverage(text: string): {
  hasSetup: boolean;
  hasDevelopment: boolean;
  hasResolution: boolean;
  ok: boolean;
  message: string;
} {
  const raw = (text || '').trim();
  const hasSetup = /起因|开端|开始|起初|原本|某日|一日|从前|先是|引入|铺垫/.test(raw)
    || raw.length > 40;
  const hasDevelopment = /经过|随后|接着|突然|却|但是|于是|冲突|转折|危机|对峙|追逐/.test(raw)
    || (raw.length > 80 && /[。！？]/.test(raw));
  const hasResolution = /结果|结局|终于|最终|从此|化解|收场|尾声|落幕|胜利|失败|回去|离开/.test(raw);
  const ok = hasSetup && hasDevelopment && hasResolution;
  const missing: string[] = [];
  if (!hasSetup) missing.push(t('起因'));
  if (!hasDevelopment) missing.push(t('经过'));
  if (!hasResolution) missing.push(t('结果'));
  const message = ok
    ? t('脚本已覆盖起因、经过、结果。')
    : t('脚本还缺：{parts}。请补全后再拆分镜，避免片子没有头尾。', { parts: missing.join('、') });
  return { hasSetup, hasDevelopment, hasResolution, ok, message };
}

export type QcIssue = {
  code: 'letterbox' | 'garbled-text' | 'title-mismatch' | 'character-too-small' | 'style-drift' | 'wardrobe-drift' | 'pov-drift' | 'frame-jump' | 'duration';
  level: 'warn' | 'error';
  message: string;
  shotId?: string;
};

/**
 * 生成后的成片检查条目（中文）。自动项能算的就算；视觉类给出可执行的检查说明。
 * pixelSample：可选，上一镜末帧与本镜首帧的边缘/中心采样，用于黑边和跳变粗检。
 */
export function buildShotQcIssues(options: {
  shot: FilmNode;
  previous?: FilmNode | null;
  shotIndex: number;
  pixelSample?: {
    /** 四边平均亮度 0–255，过低像黑边。 */
    edgeBrightness?: number;
    /** 上一镜末帧与本镜首帧中心色差 0–1，过大像硬跳。 */
    centerDelta?: number;
    /** 画面里疑似有大块高对比细碎区域（乱码/烧字粗检）。 */
    noisyTextLike?: boolean;
  };
}): QcIssue[] {
  const { shot, previous, shotIndex, pixelSample } = options;
  const issues: QcIssue[] = [];
  const title = (shot.title || '').trim();
  const prompt = (shot.prompt || '').trim();

  if (title && prompt && title.length >= 2) {
    const titleTokens = title.replace(/[\s\d第镜集]/g, '');
    if (titleTokens.length >= 2 && !prompt.includes(titleTokens.slice(0, Math.min(6, titleTokens.length)))) {
      // 标题和提示词完全无关时提示；不做强拦截
      if (![...titleTokens].some(ch => prompt.includes(ch))) {
        issues.push({
          code: 'title-mismatch',
          level: 'warn',
          shotId: shot.id,
          message: t('分镜 {index}「{title}」的标题和画面提示词对不上，请核对后再用。', {
            index: shotIndex,
            title,
          }),
        });
      }
    }
  }

  if (previous) {
    const bridge = shotBridgeLines(previous, shot);
    if (bridge.some(line => line.startsWith('警告') || line.includes('警告'))) {
      issues.push({
        code: 'pov-drift',
        level: 'warn',
        shotId: shot.id,
        message: t('分镜 {index} 与上一镜的视角或地点可能不连续，请并排看末帧和首帧。', { index: shotIndex }),
      });
    }
  }

  if (typeof pixelSample?.edgeBrightness === 'number' && pixelSample.edgeBrightness < 18) {
    issues.push({
      code: 'letterbox',
      level: 'warn',
      shotId: shot.id,
      message: t('分镜 {index} 画面四边偏黑，可能有黑边，建议重做本镜。', { index: shotIndex }),
    });
  }
  if (pixelSample?.noisyTextLike) {
    issues.push({
      code: 'garbled-text',
      level: 'error',
      shotId: shot.id,
      message: t('分镜 {index} 画面疑似有乱码或烧字，应重做本镜。', { index: shotIndex }),
    });
  }
  if (typeof pixelSample?.centerDelta === 'number' && pixelSample.centerDelta > 0.55
    && shotContinuityIntent(shot) === 'continue-action') {
    issues.push({
      code: 'frame-jump',
      level: 'warn',
      shotId: shot.id,
      message: t('分镜 {index} 首帧与上一镜末帧差异很大，连续动作衔接可能跳了。', { index: shotIndex }),
    });
  }

  return issues;
}

/** 解析连续长镜头：task 且上一镜有远程任务 id 时走续写；否则退回末帧起始。 */
export function resolveContinuousExtend(options: {
  useContinuousShot: boolean;
  videoMode: 'chat' | 'task';
  previousRemoteId?: string;
}): { extendFrom?: string; fallbackToPreviousFrame: boolean; note: string } {
  if (!options.useContinuousShot) {
    return { fallbackToPreviousFrame: false, note: '' };
  }
  if (options.videoMode === 'task' && options.previousRemoteId) {
    return {
      extendFrom: options.previousRemoteId,
      fallbackToPreviousFrame: false,
      note: t('连续长镜头：接着上一镜的视频任务继续生成。'),
    };
  }
  return {
    fallbackToPreviousFrame: true,
    note: t('当前模式或模型不能续写长镜头，已改用上一镜真实末帧作为本镜起始画面。'),
  };
}

/** 判断 HTTP 状态是否值得短暂重试（已提交任务的查询）。 */
export function isTransientPollStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 429 || status === 408;
}


/** 画面边缘平均亮度，0–255。四边都偏黑时像黑边。 */
export function edgeBrightnessFromRgba(data: Uint8ClampedArray, width: number, height: number): number {
  if (width < 4 || height < 4 || data.length < width * height * 4) return 255;
  const bandX = Math.max(1, Math.round(width * 0.06));
  const bandY = Math.max(1, Math.round(height * 0.06));
  let sum = 0;
  let count = 0;
  const add = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    count += 1;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < bandX || x >= width - bandX || y < bandY || y >= height - bandY) add(x, y);
    }
  }
  return count ? sum / count : 255;
}

/** 两帧中心区域平均色差，0–1。越大越像衔接跳了。 */
export function centerDeltaFromRgba(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 4 || height < 4) return 0;
  const x0 = Math.round(width * 0.25);
  const x1 = Math.round(width * 0.75);
  const y0 = Math.round(height * 0.25);
  const y1 = Math.round(height * 0.75);
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / (3 * 255);
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

async function framePixels(blob: Blob, width = 160, height = 90): Promise<Uint8ClampedArray> {
  if (typeof document === 'undefined') throw new Error(t('抽帧需要浏览器环境。'));
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('无法创建视频画布。'));
    ctx.drawImage(bitmap, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    bitmap.close();
  }
}

/** 从视频抽出指定时刻的一帧。首帧取开头，末帧取结尾前一点。 */
export async function captureVideoFrame(source: Blob | string, which: 'first' | 'last', signal?: AbortSignal): Promise<Blob> {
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
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error(t('无法读取视频画面。')));
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = which === 'last' ? Math.max(0, duration - 0.05) : Math.min(0.05, Math.max(0, duration / 4));
    if (Math.abs(video.currentTime - target) > 0.001) {
      video.currentTime = target;
      await new Promise<void>((resolve, reject) => {
        video.onseeked = () => resolve();
        video.onerror = () => reject(new Error(t('无法读取视频画面。')));
      });
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 720;
    canvas.height = video.videoHeight || 1280;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('无法创建视频画布。'));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => (result ? resolve(result) : reject(new Error(t('封面编码失败。')))), 'image/jpeg', 0.9);
    });
  } finally {
    video.src = '';
    if (revoke) URL.revokeObjectURL(url);
  }
}

export async function sampleShotFrames(options: {
  current: Blob | string;
  previous?: Blob | string | null;
  signal?: AbortSignal;
}): Promise<{
  edgeBrightness: number;
  centerDelta?: number;
  firstFrame: Blob;
  previousLastFrame?: Blob;
}> {
  const firstFrame = await captureVideoFrame(options.current, 'first', options.signal);
  const firstPixels = await framePixels(firstFrame);
  const edgeBrightness = edgeBrightnessFromRgba(firstPixels, 160, 90);
  if (!options.previous) return { edgeBrightness, firstFrame };
  const previousLastFrame = await captureVideoFrame(options.previous, 'last', options.signal);
  const prevPixels = await framePixels(previousLastFrame);
  const centerDelta = centerDeltaFromRgba(prevPixels, firstPixels, 160, 90);
  return { edgeBrightness, centerDelta, firstFrame, previousLastFrame };
}
