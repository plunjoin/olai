import { generateAudio, generateImage, generateVideo, mediaOutputs, safeMediaURL } from '../lib/api';
import { ensurePlayableAudioBlob } from '../lib/audio';
import { imageDimensions } from '../lib/generation';
import { imageResolutionWarning, readImageResolution } from '../lib/imageResolution';
import { referenceImageBlob } from '../lib/imageReference';
import { captureVideoCover } from '../lib/videoCover';
import { generateLrcFromPrompt } from '../lib/lrc';
import { isStoredMedia, registerStoredBlob } from '../lib/mediaStorage';
import { parseSong, songLyrics, sungLines } from '../lib/music';
import { readAudioDuration } from '../lib/lyricAlignment';
import { base64Blob } from '../lib/api';
import type { Asset, CreationMeta, MediaKind } from '../lib/types';
import { t } from '../lib/i18n';
import { notify, uid } from './ui';
import { assets, creating, errorText, modelCatalog, saveAsset, settings, status, touchConversation } from './studioState';
import { leakedTitle } from '../lib/titles';
import { autoTitleWork } from './studioTitles';
import { pollVideo } from './studioVideo';

export async function saveCompletedAsset(asset: Asset): Promise<string | undefined> {
  let resolutionWarning: string | undefined;
  if (asset.kind === 'image' && (asset.blob || asset.url)) {
    try {
      const resolution = await readImageResolution(asset.blob || asset.url!);
      asset.imageWidth = resolution.width;
      asset.imageHeight = resolution.height;
      resolutionWarning = imageResolutionWarning(resolution, asset.options.image_size);
    } catch { /* Keep the original image when dimensions cannot be read. */ }
  }
  if (asset.kind === 'music' && asset.song && !asset.song.instrumental && asset.blob) {
    try {
      asset.audioDuration = await readAudioDuration(asset.blob);
      asset.lrc = generateLrcFromPrompt(sungLines(asset.song), asset.audioDuration, asset.song.title);
    } catch { /* Keep the labelled estimate. */ }
  }
  if (asset.kind === 'video' && (asset.blob || asset.url)) {
    try {
      asset.coverUrl = await captureVideoCover(asset.blob || asset.url!);
      asset.coverStatus = 'completed';
      asset.coverError = undefined;
    } catch { /* Keep the gradient poster. */ }
  }
  await saveAsset(asset);
  touchConversation(asset.conversationId);
  return resolutionWarning;
}

/** Load the image a revision builds on so follow-up instructions keep visual context. */
async function revisionImageBlob(revisionOf?: string): Promise<Blob | undefined> {
  if (!revisionOf) return undefined;
  const parent = assets.value.find(asset => asset.id === revisionOf);
  if (!parent) return undefined;
  if (parent.blob instanceof Blob && parent.blob.type.startsWith('image/')) return referenceImageBlob(parent.blob);
  if (!parent.url) return undefined;
  try {
    const response = await fetch(safeMediaURL(parent.url), { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return undefined;
    const blob = await response.blob();
    return blob.type.startsWith('image/') ? referenceImageBlob(blob) : undefined;
  } catch { return undefined; }
}

/** The server percent-encodes the public alias so non-ASCII names survive headers. */
function servedModelLabel(response: Response): string | undefined {
  const raw = response.headers.get('X-Olai-Model');
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw).trim().slice(0, 80) || undefined;
  } catch {
    return undefined;
  }
}

export async function generate(kind: MediaKind, prompt: string, options: Record<string, string | number>, retry?: Asset, referenceImages?: Blob[], meta?: CreationMeta) {
  if (!status.value.ready) { notify(t('创作服务尚未就绪，请联系服务提供方。')); return; }
  if (!prompt.trim()) return;
  if (assets.value.some(asset => asset.kind === kind && asset.status === 'pending' && asset.id !== retry?.id)) {
    notify(t('同类型作品正在生成，请等待完成。'));
    return;
  }
  const modelId = typeof options.modelId === 'string' && options.modelId ? options.modelId : undefined;
  const modelContext = modelId ? { modelId } : undefined;
  // Record the public alias of the selected model up front; the server replaces
  // or fills it from the response header, including for the default model.
  const selectedModel = modelId ? modelCatalog.value.find(model => model.id === modelId) : undefined;
  const videoMode: 'chat' | 'task' = modelId
    ? status.value.videoModeForModel?.[modelId] || (selectedModel?.kind === 'video' ? status.value.videoMode : 'task')
    : status.value.videoMode;
  const modelLabel = (selectedModel?.name || '').trim().slice(0, 80);
  const asset: Asset = {
    id: retry?.id || uid(), kind, prompt, options, createdAt: Date.now(), status: 'pending',
    // New works start private; publishing is an explicit action. A retry keeps
    // the visibility the work already has.
    visibility: retry?.visibility ?? 'private',
    requestId: retry?.requestId || meta?.requestId,
    conversationId: retry?.conversationId || meta?.conversationId,
    revisionOf: retry?.revisionOf || meta?.revisionOf,
    version: retry?.version ?? meta?.version,
    ...(modelLabel ? { modelLabel } : {}),
    ...(retry?.title && !leakedTitle(retry.title) ? { title: retry.title } : {}),
  };
  creating.value[kind] = true;
  await saveAsset(asset);
  try {
    if (kind === 'music' && typeof options.song === 'string') {
      asset.song = parseSong(options.song);
      asset.coverStatus = options.generate_cover === 1 ? 'pending' : undefined;
      asset.lyrics = songLyrics(asset.song);
      const lines = sungLines(asset.song);
      asset.lrc = lines ? generateLrcFromPrompt(lines, Number(options.duration) || 60, asset.song.title || t('未命名歌曲')) : undefined;
      asset.lrcSource = lines ? 'estimated' : undefined;
      await saveAsset(asset);
    }
    // Summarize the prompt with the default chat model while it generates, so
    // the library never has to show a truncated prompt as the work's name.
    // Music with its own song title already has a suitable name.
    if (!asset.title && !(kind === 'music' && asset.song?.title?.trim())) void autoTitleWork(asset);
    let response: Response;
    if (kind === 'video') {
      response = await generateVideo({ prompt, options, mode: videoMode, context: modelContext, ...(referenceImages?.length && videoMode === 'task' ? { inputImage: referenceImages[0] } : {}) });
    } else if (kind === 'image') {
      // A revision carries the previous image as the first reference so the new
      // instruction edits it instead of starting over.
      const base = await revisionImageBlob(asset.revisionOf);
      const images = base
        ? [base, ...(referenceImages || []).filter(image => image !== base)].slice(0, 4)
        : referenceImages;
      response = await generateImage({
        prompt,
        mode: (status.value.imageMode || settings.value.imageEngineMode || 'auto') as any,
        size: imageDimensions(String(options.aspect_ratio || 'auto'), String(options.image_size || '1K')),
        aspectRatio: String(options.aspect_ratio || 'auto'),
        imageSize: String(options.image_size || '1K'),
        reasoningEffort: String(options.reasoning_effort || 'medium'),
        n: typeof options.n === 'number' ? options.n : 1,
        referenceImages: images?.length ? images : undefined,
        context: modelContext,
      });
    } else {
      response = await generateAudio({
        prompt,
        duration: options.duration !== undefined ? Number(options.duration) : undefined,
        song: asset.song,
        context: modelContext,
      });
    }
    let resolutionWarning: string | undefined;
    // The public alias of the model that actually served this request. It is
    // saved with the work so the gallery detail can show it later.
    const servedModel = servedModelLabel(response);
    if (servedModel) asset.modelLabel = servedModel;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('json')) {
      const json = await response.json();
      if (kind === 'video' && json.status === 'failed') throw new Error(json.errors?.[0]?.message || t('视频生成失败，请重试。'));
      if (kind === 'video' && videoMode === 'task') {
        if (typeof json.id !== 'string' || !json.id || !['queued', 'pending', 'in_progress', 'processing', 'completed'].includes(json.status)) throw new Error(t('暂未收到视频任务，请重试或检查服务连接。'));
        const task = { ...asset, remoteId: json.id };
        await saveAsset(task);
        void pollVideo(task);
        return;
      }
      const outputs = mediaOutputs(json, kind);
      if (!outputs.length) throw new Error(kind === 'music' ? t('暂未收到音乐文件，请重试或检查服务连接。') : kind === 'video' ? t('暂未收到视频文件，请重试或检查服务连接。') : t('暂未收到图片，请重试或检查服务连接。'));
      for (let i = 0; i < outputs.length; i++) {
        const output = outputs[i];
        let blob: Blob | undefined;
        let url: string | undefined;
        if (output.base64) blob = base64Blob(output.base64, output.mime);
        else if (output.url) {
          const mediaUrl = safeMediaURL(output.url);
          url = mediaUrl;
          try {
            const media = await fetch(mediaUrl, { signal: AbortSignal.timeout(20_000) });
            if (media.ok) {
              const downloaded = await media.blob();
              if (downloaded.size && (downloaded.type.startsWith('image/') || downloaded.type.startsWith('audio/') || downloaded.type.startsWith('video/') || downloaded.type === 'application/octet-stream')) {
                blob = kind === 'music' ? await ensurePlayableAudioBlob(downloaded) : downloaded;
                if (isStoredMedia(output.url)) registerStoredBlob(blob, output.url);
                else url = undefined;
              }
            }
          } catch { /* Retain the remote URL. */ }
        }
        const completed: Asset = { ...asset, id: i ? uid() : asset.id, status: 'completed', blob, url, lrc: asset.lrc };
        // Upstream Flow Music covers arrive as image_url on the clip. Prefer that
        // over kicking off a separate generate_cover image job.
        if (kind === 'music' && output.coverUrl) {
          completed.coverUrl = safeMediaURL(output.coverUrl);
          completed.coverStatus = 'completed';
          completed.coverError = undefined;
        }
        const warning = await saveCompletedAsset(completed);
        resolutionWarning ||= warning;
      }
    } else {
      if (!contentType.startsWith(kind === 'image' ? 'image/' : kind === 'video' ? 'video/' : 'audio/') && !contentType.includes('octet-stream')) throw new Error(t('服务返回了不支持的媒体格式，请检查接口设置。'));
      let blob = await response.blob();
      if (!blob.size) throw new Error(t('服务返回了空文件。'));
      if (kind === 'music') blob = await ensurePlayableAudioBlob(blob);
      resolutionWarning = await saveCompletedAsset({ ...asset, status: 'completed', blob, lrc: asset.lrc });
    }
    const done = asset.visibility === 'private'
      ? t('创作完成，已加入你的作品库。发布到广场后大家就能看到。')
      : t('创作完成，已加入你的作品库。');
    notify(resolutionWarning ? t('{warning} 原图已保存到作品库。', { warning: resolutionWarning }) : done);
  } catch (error) {
    await saveAsset({ ...asset, status: 'failed', coverStatus: undefined, error: errorText(error) });
    touchConversation(asset.conversationId);
    notify(errorText(error));
  } finally {
    creating.value[kind] = false;
  }
}
