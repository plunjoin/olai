import { request, safeMediaURL } from '../lib/api';
import { downloadImageAlbum } from '../lib/imageDownload';
import { syncAllCanvasAlbums } from '../lib/canvasAlbumSync';
import type { Asset, Conversation, Settings } from '../lib/types';
import { loadMemoryState } from '../lib/memory';
import { loadStatus } from '../lib/status';
import {
  getAll, initializeStorage, loadSettings, put, remove, saveSettings, setAssetVisibility, syncGuestRecords,
} from '../lib/storage';
import { t } from '../lib/i18n';
import { notify, downloadBlob } from './ui';
import { confirmAction } from './dialog';
import { close as closePlayer, activeMedia } from './player';
import {
  account, activeId, assets, conversations, errorText, jobs, loadError, memoryState,
  modelCatalog, persistError, ready, settings, status, syncFailures, syncing, visibilityBusyIds,
} from './studioState';

let initialized: Promise<void> | null = null;

export {
  account, activeAssets, activeConversation, activeId, aligningIds, assets, chatBusy, completedCount,
  conversations, creating, kindBusy, loadError, memoryState, modelCatalog, modelSelection, modelsFor,
  ready, settings, status, syncFailures, syncing, visibilityBusyIds,
} from './studioState';
export { newConversation, conversationKind, prepareConversation, startCreation, openConversation,
  renameConversation, deleteConversation, sendMessage, stopChat } from './studioChat';
import { generate } from './studioGenerate';
export { generate } from './studioGenerate';
import { pollVideo, captureStoredVideoCover } from './studioVideo';
import { generateMusicCover } from './studioMusic';
export { downloadCover, retryCover, alignMusicLyrics, saveMusicLyricTimeline, composeForMusic } from './studioMusic';


/** Publishes or withdraws a completed work, updating every card that shows it. */
export async function toggleAssetVisibility(asset: Asset): Promise<Asset | undefined> {
  if (visibilityBusyIds.value.includes(asset.id)) return;
  visibilityBusyIds.value = [...visibilityBusyIds.value, asset.id];
  try {
    const visibility = await setAssetVisibility(asset.id, asset.visibility === 'private' ? 'public' : 'private');
    const current = assets.value.find(item => item.id === asset.id) || asset;
    const updated = { ...current, visibility } as Asset;
    assets.value = assets.value.map(item => item.id === asset.id ? updated : item);
    notify(visibility === 'private' ? t('已从广场撤回，作品只对你可见。') : t('已发布到广场，大家可以看到这件作品了。'));
    return updated;
  } catch (error) {
    notify(errorText(error));
    return undefined;
  } finally {
    visibilityBusyIds.value = visibilityBusyIds.value.filter(id => id !== asset.id);
  }
}

export async function initStudio(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    settings.value = loadSettings();
    try {
      try {
        account.value = await initializeStorage();
      } catch (accountError) {
        notify(t('账号服务未就绪，已切换为本地离线模式（{detail}）', { detail: errorText(accountError) }));
      }
      const [chats, works] = await Promise.all([getAll<Conversation>('conversations'), getAll<Asset>('assets')]);
      conversations.value = (chats || []).map(conversation => ({
        ...conversation,
        messages: Array.isArray(conversation?.messages)
          ? conversation.messages.map(message => message.role === 'assistant' && !message.content && !message.error ? { ...message, interrupted: true } : message)
          : [],
      })).sort((a, b) => b.updatedAt - a.updatedAt);
      const savedActive = localStorage.getItem('olai.active') || localStorage.getItem('studio.active') || '';
      activeId.value = conversations.value.some(item => item.id === savedActive) ? savedActive : (conversations.value[0]?.id || '');
      const recovered = (works || []).filter(Boolean).map(asset => asset.status === 'pending' && !(asset.kind === 'video' && asset.remoteId)
        ? { ...asset, status: 'failed' as const, error: t('上次请求被中断，请点击重试。') }
        : asset).sort((a, b) => b.createdAt - a.createdAt);
      assets.value = recovered;
      await Promise.all(recovered.filter(asset => asset.status === 'failed').map(asset => put('assets', asset).catch(() => {})));
      try {
        assets.value = await syncAllCanvasAlbums(account.value.user?.id ?? null, assets.value);
      } catch { /* Existing separate works stay until the next load. */ }
      ready.value = true;
      void loadStatus().then(value => { status.value = value; });
      void refreshModels();
      if (account.value.user) {
        // Memory is a private enhancement: a failure must never block the studio.
        void loadMemoryState().then(value => { memoryState.value = value; }).catch(() => {});
        void runGuestSync(account.value.user.id);
      }
      for (const asset of assets.value) {
        if (asset.kind === 'video' && asset.status === 'pending' && asset.remoteId) void pollVideo(asset);
        if (asset.kind === 'music' && asset.status === 'completed' && asset.coverStatus === 'pending') void generateMusicCover(asset);
        if (asset.kind === 'video' && asset.status === 'completed' && !asset.coverUrl && (asset.blob || asset.url)) void captureStoredVideoCover(asset);
      }
    } catch (error) {
      loadError.value = t('读取数据失败：{detail}', { detail: errorText(error) });
      notify(loadError.value);
    }
  })();
  return initialized;
}

export async function refreshModels() {
  if (!status.value.ready) return;
  try {
    const response = await request('models');
    const data = await response.json();
    if (!Array.isArray(data?.models)) return;
    modelCatalog.value = data.models.filter((model: any) => model && typeof model.id === 'string' && typeof model.name === 'string'
      && ['chat', 'image', 'video', 'music'].includes(model.kind));
  } catch { /* The server default model keeps working. */ }
}

export async function runGuestSync(userId: string) {
  if (syncing.value) return;
  syncing.value = true;
  try {
    const report = await syncGuestRecords(userId);
    if (account.value.user?.id !== userId) return;
    syncFailures.value = report.failures;
    if (report.synced.canvases.length) window.dispatchEvent(new CustomEvent('olai:canvas-import', { detail: userId }));
    if (!report.failures.length) notify(report.deviceOnly ? t('画布项目已同步，部分图片仅保存在当前设备。') : t('本地数据与云端附件已同步。'));
    if (report.synced.conversations.length || report.synced.assets.length) {
      const [chats, works] = await Promise.all([getAll<Conversation>('conversations'), getAll<Asset>('assets')]);
      if (account.value.user?.id !== userId) return;
      conversations.value = (chats || []).map(conversation => ({ ...conversation, messages: Array.isArray(conversation?.messages) ? conversation.messages : [] })).sort((a, b) => b.updatedAt - a.updatedAt);
      assets.value = (works || []).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
      try {
        assets.value = await syncAllCanvasAlbums(userId, assets.value);
      } catch { /* Existing separate works stay until the next load. */ }
    }
  } catch (error) {
    syncFailures.value = [...syncFailures.value, t('游客记录后台同步未完成，本地内容已保留。{detail}', { detail: error instanceof Error ? error.message : t('请重试。') })];
  } finally {
    syncing.value = false;
  }
}

export function changeSettings(next: Settings, showToast = false) {
  settings.value = next;
  saveSettings(next);
  if (showToast) notify(t('设置已保存'));
}

export async function deleteAsset(id: string) {
  if (!await confirmAction(t('删除这件作品？'), t('作品及关联歌词将从{target}删除。建议先下载备份，此操作无法撤销。', { target: account.value.user ? t('你的账号') : t('此浏览器') }))) return;
  try {
    jobs.get(`lyrics:${id}`)?.abort();
    jobs.get(`cover:${id}`)?.abort();
    if (activeMedia.value?.id === id) closePlayer();
    await remove('assets', id);
    assets.value = assets.value.filter(asset => asset.id !== id);
    notify(t('作品已删除'));
  } catch (error) { persistError(error); }
}

export async function downloadAsset(asset: Asset) {
  if (asset.kind === 'image') {
    const failed = await downloadImageAlbum(asset);
    if (failed > 0) notify(t('已打开原始媒体链接，可在新页面保存。'));
    return;
  }
  const extension = asset.blob?.type.includes('jpeg') ? 'jpg' : asset.blob?.type.includes('webp') ? 'webp' : asset.blob?.type.includes('wav') ? 'wav' : asset.kind === 'image' ? 'png' : asset.kind === 'video' ? 'mp4' : 'mp3';
  const fileName = `olai-${asset.kind}-${asset.id.slice(0, 8)}.${extension}`;
  if (asset.blob) downloadBlob(asset.blob, fileName);
  else if (asset.url) {
    try {
      const response = await fetch(safeMediaURL(asset.url), { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error();
      downloadBlob(await response.blob(), fileName);
    } catch {
      const anchor = document.createElement('a');
      anchor.href = safeMediaURL(asset.url);
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.download = fileName;
      anchor.click();
      notify(t('已打开原始媒体链接，可在新页面保存。'));
    }
  }
  if (asset.kind === 'music' && asset.lyrics) downloadBlob(new Blob([asset.lyrics], { type: 'text/plain' }), `olai-music-${asset.id.slice(0, 8)}.txt`);
  if (asset.kind === 'music' && asset.lrc) downloadBlob(new Blob([asset.lrc], { type: 'text/plain' }), `olai-music-${asset.id.slice(0, 8)}.lrc`);
}

export function retryAsset(asset: Asset) { void generate(asset.kind, asset.prompt, asset.options, asset); }
