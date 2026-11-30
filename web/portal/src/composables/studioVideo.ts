import { request, videoContent } from '../lib/api';
import { captureVideoCover } from '../lib/videoCover';
import type { Asset } from '../lib/types';
import { t } from '../lib/i18n';
import { notify } from './ui';
import {
  assets, delay, errorText, jobs, saveAsset, touchConversation, videoCoverAttempts,
} from './studioState';
import { saveCompletedAsset } from './studioGenerate';

export async function pollVideo(original: Asset) {
  if (!original.remoteId || jobs.has(original.id)) return;
  const controller = new AbortController();
  jobs.set(original.id, controller);
  try {
    for (let attempt = 0; attempt < 240; attempt++) {
      const response = await request(`videos/${encodeURIComponent(original.remoteId)}`, { signal: controller.signal });
      const video = await response.json();
      if (video.status === 'failed') throw new Error(video.error?.message || video.error || t('视频生成失败，请重试。'));
      if (video.status === 'completed') {
        let blob: Blob;
        try { blob = await videoContent(original.remoteId, controller.signal); }
        catch (error) {
          if ((error as Error & { status?: number }).status !== 409) throw error;
          await delay(5000, controller.signal);
          continue;
        }
        await saveCompletedAsset({ ...original, status: 'completed', blob, url: undefined, error: undefined });
        notify(t('你的视频已生成，去看看吧。'));
        return;
      }
      if (!['in_progress', 'queued', 'pending', 'processing'].includes(video.status)) throw new Error(t('无法识别视频任务状态：{status}', { status: video.status || t('空') }));
      await delay(5000, controller.signal);
    }
    throw new Error(t('视频任务仍未完成；重新打开页面后可以继续查询。'));
  } catch (error) {
    if (!controller.signal.aborted) {
      await saveAsset({ ...original, status: 'failed', error: errorText(error) });
      touchConversation(original.conversationId);
    }
  } finally {
    jobs.delete(original.id);
  }
}

export async function captureStoredVideoCover(original: Asset) {
  const jobId = `videocover:${original.id}`;
  if (jobs.has(jobId) || videoCoverAttempts.has(original.id) || original.kind !== 'video' || original.status !== 'completed' || original.coverUrl) return;
  const source = original.blob || original.url;
  if (!source) return;
  videoCoverAttempts.add(original.id);
  const controller = new AbortController();
  jobs.set(jobId, controller);
  try {
    const coverUrl = await captureVideoCover(source);
    if (controller.signal.aborted) return;
    const current = assets.value.find(asset => asset.id === original.id);
    if (!current || current.coverUrl) return;
    await saveAsset({ ...current, coverUrl, coverStatus: 'completed', coverError: undefined });
  } catch { /* Keep the gradient poster. */ } finally {
    jobs.delete(jobId);
  }
}
