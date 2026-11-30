import { request, mediaOutputs, safeMediaURL } from '../lib/api';
import { alignLyricsToAudio } from '../lib/lyricAlignment';
import { composeSong } from '../lib/music';
import { isStoredMedia } from '../lib/mediaStorage';
import type { Asset } from '../lib/types';
import { t } from '../lib/i18n';
import { downloadBlob, notify } from './ui';
import { aligningIds, assets, errorText, jobs, saveAsset, status } from './studioState';

export async function generateMusicCover(original: Asset) {
  const jobId = `cover:${original.id}`;
  if (jobs.has(jobId) || original.kind !== 'music' || original.status !== 'completed') return;
  const controller = new AbortController();
  jobs.set(jobId, controller);
  try {
    const response = await request('generate/image', {
      method: 'POST',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]),
      body: JSON.stringify({ action: 'cover', song: original.song, prompt: original.prompt, inspiration: original.options.inspiration, lyrics: original.lyrics }),
    });
    let coverUrl: string;
    if (response.headers.get('content-type')?.includes('json')) {
      const output = mediaOutputs(await response.json(), 'image')[0];
      if (!output) throw new Error(t('服务没有返回封面图片。'));
      if (output.base64 && output.mime.startsWith('image/')) coverUrl = `data:${output.mime};base64,${output.base64}`;
      else if (output.url) coverUrl = safeMediaURL(output.url);
      else throw new Error(t('服务没有返回有效封面图片。'));
    } else {
      if (!response.headers.get('content-type')?.startsWith('image/')) throw new Error(t('服务没有返回有效封面图片。'));
      const blob = await response.blob();
      if (!blob.size) throw new Error(t('服务返回了空封面图片。'));
      coverUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); });
    }
    if (/^https?:/.test(coverUrl) && !isStoredMedia(coverUrl)) {
      try {
        const downloaded = await fetch(coverUrl, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) });
        if (downloaded.ok && downloaded.headers.get('content-type')?.startsWith('image/')) {
          const blob = await downloaded.blob();
          coverUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); });
        }
      } catch { /* Retain the source URL. */ }
    }
    const current = assets.value.find(asset => asset.id === original.id);
    if (!current || controller.signal.aborted) return;
    await saveAsset({ ...current, coverUrl, coverStatus: 'completed', coverError: undefined });
    notify(t('歌曲封面已生成并保存。'));
  } catch (error) {
    if (controller.signal.aborted) return;
    const current = assets.value.find(asset => asset.id === original.id);
    if (current) await saveAsset({ ...current, coverStatus: 'failed', coverError: errorText(error) });
    notify(t('封面暂未生成，音乐已保存，可继续播放或下载。'));
  } finally {
    jobs.delete(jobId);
  }
}

export async function downloadCover(asset: Asset) {
  if (!asset.coverUrl) return;
  try {
    const response = await fetch(safeMediaURL(asset.coverUrl), { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    const extension = blob.type.includes('jpeg') ? 'jpg' : blob.type.includes('webp') ? 'webp' : 'png';
    downloadBlob(blob, `olai-cover-${asset.id.slice(0, 8)}.${extension}`);
  } catch { notify(t('封面下载失败，请检查原图片链接是否仍可用。')); }
}

export function retryCover(asset: Asset) {
  if (asset.status !== 'completed' || asset.kind !== 'music' || asset.coverStatus === 'pending') return;
  void saveAsset({ ...asset, options: { ...asset.options, generate_cover: 1 }, coverStatus: 'pending', coverError: undefined });
}

export async function alignMusicLyrics(asset: Asset) {
  const jobId = `lyrics:${asset.id}`;
  if (jobs.has(jobId) || !status.value.ready) return;
  const controller = new AbortController();
  jobs.set(jobId, controller);
  aligningIds.value = [...aligningIds.value, asset.id];
  try {
    const result = await alignLyricsToAudio(asset, AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]));
    const current = assets.value.find(item => item.id === asset.id);
    if (!current || controller.signal.aborted) return;
    await saveAsset({ ...current, lrc: result.lrc, lrcSource: 'audio', audioDuration: result.duration, lrcError: undefined });
    notify(t('歌词已按实际音频校准，可试听检查或下载 LRC。'));
  } catch (error) {
    if (controller.signal.aborted) return;
    const detail = errorText(error);
    const message = detail.includes('原歌词')
      ? t('歌词校准未完成：{detail}', { detail })
      : t('歌词校准未完成：{detail}。原歌词时间轴已保留。', { detail });
    const current = assets.value.find(item => item.id === asset.id);
    if (current) await saveAsset({ ...current, lrcError: message });
    notify(message);
  } finally {
    jobs.delete(jobId);
    aligningIds.value = aligningIds.value.filter(id => id !== asset.id);
  }
}

export async function saveMusicLyricTimeline(asset: Asset, lrc: string) {
  const current = assets.value.find(item => item.id === asset.id) || asset;
  await saveAsset({ ...current, lrc, lrcSource: 'manual', lrcError: undefined });
  notify(t('歌词时间轴已保存，可试听检查。'));
}

export async function composeForMusic(prompt: string, style: string, instrumental: boolean) {
  if (!status.value.ready) throw new Error(t('请先连接创作服务，再整理歌曲。'));
  return composeSong(prompt, style, instrumental);
}
