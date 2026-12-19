import { request, safeMediaURL } from './api';
import { t } from './i18n';

const LOAD_TIMEOUT = 15_000;
const SEEK_TIMEOUT = 10_000;
const FRAME_EDGE = 512;

function waitForEvent(video: HTMLVideoElement, event: keyof HTMLMediaElementEventMap, timeout: number, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', failed);
      if (error) reject(error); else resolve();
    };
    const ready = () => finish();
    const failed = () => finish(new Error(t('无法读取视频画面。')));
    const timer = setTimeout(() => finish(new Error(message)), timeout);
    video.addEventListener(event, ready);
    video.addEventListener('error', failed);
  });
}

async function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  const target = Math.max(0, time);
  if (Math.abs(video.currentTime - target) < 0.05 && video.readyState >= 2) return;
  const seeked = waitForEvent(video, 'seeked', SEEK_TIMEOUT, t('视频跳转超时。'));
  try { video.currentTime = target; } catch { /* await seeked */ }
  await seeked;
  if (video.readyState < 2) await waitForEvent(video, 'loadeddata', SEEK_TIMEOUT, t('视频画面加载超时。'));
}

/** Evenly spaced sample times across the clip, avoiding the very end. */
export function analysisSampleTimes(duration: number, count = 3): number[] {
  const n = Math.max(1, Math.min(6, Math.floor(count)));
  if (!duration || !Number.isFinite(duration) || duration <= 0) return [0.1];
  const end = Math.max(0.05, duration - 0.05);
  if (n === 1) return [Math.min(0.2, end)];
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = (i / (n - 1)) * end;
    times.push(Math.round(Math.max(0, Math.min(t0, end)) * 100) / 100);
  }
  return [...new Set(times)];
}

/**
 * Sample JPEG data URLs from a reference video in the browser.
 * This is local visual capture only; it does not call any model.
 */
export async function sampleVideoFrames(source: Blob | string, count = 3): Promise<string[]> {
  if (typeof document === 'undefined') throw new Error(t('参考视频抽帧需要浏览器环境。'));
  const objectURL = typeof source === 'string' ? undefined : URL.createObjectURL(source);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  Object.assign(video.style, {
    position: 'fixed', left: '-9999px', top: '0', width: '1px', height: '1px',
    opacity: '0', pointerEvents: 'none',
  });
  document.body.appendChild(video);
  try {
    video.src = objectURL ?? safeMediaURL(source as string);
    if (!video.src) throw new Error(t('视频地址无效。'));
    if (video.readyState < 1) await waitForEvent(video, 'loadedmetadata', LOAD_TIMEOUT, t('视频信息读取超时。'));
    if (!video.videoWidth || !video.videoHeight) throw new Error(t('视频尺寸无效。'));
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const times = analysisSampleTimes(duration, count);
    const scale = Math.min(1, FRAME_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(t('无法创建抽帧画布。'));
    const frames: string[] = [];
    for (const time of times) {
      await seekTo(video, time);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      if (!/^data:image\/jpeg[;,]/i.test(dataUrl)) throw new Error(t('参考帧编码失败。'));
      frames.push(dataUrl);
    }
    return frames;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (objectURL) URL.revokeObjectURL(objectURL);
  }
}

/**
 * Sample frames locally, then ask the chat model to describe motion and camera.
 * Spends chat points when called. Callers must not invoke this for screenshots or offline checks.
 */
export async function analyzeReferenceVideo(
  source: Blob | string,
  options: { note?: string; signal?: AbortSignal; frameCount?: number } = {},
): Promise<string> {
  const frames = await sampleVideoFrames(source, options.frameCount ?? 3);
  const response = await request('chat/completions', {
    method: 'POST',
    signal: options.signal,
    body: JSON.stringify({
      action: 'analyze-frames',
      frames,
      note: options.note?.trim() || undefined,
      stream: false,
      temperature: 0.2,
    }),
  }, true);
  const json = await response.json();
  const content = json.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error(t('参考视频画面分析没有返回结果。'));
  }
  return content.trim();
}

