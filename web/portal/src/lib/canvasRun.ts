import { nextTick, onBeforeUnmount, ref } from 'vue';
import { confirmAction } from '../composables/dialog';
import { account, assets, status } from '../composables/studioState';
import { notify, uid } from '../composables/ui';
import { request } from './api';
import { newNode, vacantPosition, type CanvasData, type CanvasNode } from './canvas';
import { ALBUM_LIMIT, mergeAlbum, withAlbumLock } from './canvasAlbum';
import { canvasResults, chooseCanvasAlbum } from './canvasAlbumSync';
import { batchEstimate, batchJobs, retryJob, runScenes, type BatchJob } from './canvasBatch';
import type { CanvasStore } from './canvasEditor';
import { executeImages, type CanvasOutput } from './canvasExecutor';
import { storedId } from './canvasStorage';
import { t } from './i18n';
import { readImageResolution } from './imageResolution';
import { canvases, put } from './storage';
import type { Asset, ImageEngineMode } from './types';

export function useCanvasRun(store: CanvasStore, user: string | null) {
  const { nodes, edges, findNode, addNodes, addEdges } = store.flow;
  const busy = ref(false);
  const progress = ref('');
  const controller = new AbortController();
  const { signal } = controller;
  const here = (id: string) => !signal.aborted && store.isCurrent(id) && (account.value.user?.id ?? null) === user;
  const read = (id: string) => canvases.readMedia(id, user);
  const notFiled = t('图片已保留，写入我的库失败。');
  onBeforeUnmount(() => controller.abort());

  async function fileImage(nodeId: string, data: CanvasData, blob: Blob, project: string) {
    if (!here(project) || !data.mediaId || !data.params || !nodeId) return;
    if (!data.assetId) data.assetId = uid(); // A lost acknowledgement must retry the same work.
    const albumId = data.assetId;
    if (data.mediaId.startsWith('local_') && account.value.mediaStorage === 'oss') {
      data.mediaId = await canvases.storeMedia(blob, data.mediaId.slice(6), user);
    }
    const resolution = await readImageResolution(blob).catch(() => undefined);
    if (!here(project)) return;
    const { aspectRatio, size } = data.params;
    const url = data.mediaId.startsWith('local_') ? undefined : `/api/media/${data.mediaId}`;
    await withAlbumLock(albumId, async () => {
      if (!here(project)) return;
      const existing = assets.value.find(item => item.id === albumId);
      const { asset, filed } = mergeAlbum(existing, {
        albumId, nodeId, blob, url, title: data.title, prompt: data.prompt,
        width: resolution?.width, height: resolution?.height, aspectRatio, size,
      });
      if (!filed) {
        data.error = t('这组图已有 {n} 张，这张没有再写入。', { n: ALBUM_LIMIT });
        return;
      }
      if (!here(project)) return;
      await put('assets', asset, user);
      if (!here(project)) return;
      assets.value = existing
        ? assets.value.map(item => item.id === albumId ? asset : item)
        : [asset, ...assets.value.filter(item => item.id !== albumId)];
      delete data.error;
    });
  }
  async function claimCover(nodeId: string, albumId: string, project: string) {
    await withAlbumLock(albumId, async () => {
      if (!here(project)) return;
      const existing = assets.value.find(item => item.id === albumId);
      if (!existing || existing.kind !== 'image' || existing.coverNodeId) return;
      const asset: Asset = { ...existing, coverNodeId: nodeId };
      await put('assets', asset, user);
      if (!here(project)) return;
      assets.value = assets.value.map(item => item.id === albumId ? asset : item);
    });
  }
  async function refile(data: CanvasData) {
    if (busy.value || !data.mediaId) return;
    const nodeId = nodes.value.find(node => node.data === data)?.id;
    if (!nodeId) return;
    const project = store.active.value.id;
    busy.value = true;
    try { await fileImage(nodeId, data, await read(data.mediaId), project); }
    catch { notify(notFiled); }
    finally { busy.value = false; }
  }
  async function accept(nodeId: string, data: CanvasData, output: CanvasOutput, project: string) {
    if (!here(project)) return;
    if ('error' in output) { data.status = 'failed'; data.error = output.error; return; }
    try {
      data.mediaId = output.url ? storedId(output.url) : await canvases.storeMedia(output.blob, uid(), user, true);
      data.status = 'success';
      data.error = notFiled;
      if (!data.mediaId.startsWith('local_') || account.value.mediaStorage !== 'oss') await fileImage(nodeId, data, output.blob, project);
    } catch {
      if (!data.mediaId) {
        data.status = 'failed';
        data.error = t('图片保存失败，请检查存储空间。');
      }
    }
  }
  function place(source: string, job: BatchJob, taskId: string, number: number, albumId: string) {
    const parent = findNode(source)!;
    const anchor = { x: parent.position.x + 420, y: parent.position.y };
    const result = newNode(uid(), 'result', vacantPosition(nodes.value, 'result', store.stacked.value, anchor));
    result.data = {
      taskId, assetId: albumId, status: 'queued', title: `${job.title.slice(0, 95)} ${number}`,
      prompt: job.prompt, params: { ...job.params }, referenceId: job.mediaId,
    };
    addNodes(result);
    addEdges({ id: uid(), source, target: result.id, targetHandle: 'generate' });
    return result.id;
  }
  async function run(source: string, selected: number[] = [], retryId?: string, keepOriginal = false) {
    if (busy.value || store.switching.value) return;
    const project = store.active.value.id;
    busy.value = true;
    try {
      const graph = store.graph();
      const retryNodeId = retryId;
      const original = retryNodeId ? findNode(retryNodeId)?.data : undefined;
      const canvasAlbum = chooseCanvasAlbum(canvasResults(nodes.value as CanvasNode[]), assets.value);
      const hadAlbum = !!(canvasAlbum || original?.assetId);
      const albumId = canvasAlbum || original?.assetId || uid();
      if (original && original.assetId !== albumId) original.assetId = albumId;
      const jobs = original ? [retryJob(original)] : batchJobs(graph, source, selected);
      if (keepOriginal) retryId = undefined;
      const retry = keepOriginal ? undefined : original;
      const response = await request('canvas/quota', { headers: { 'X-Olai-User': user ?? 'guest' }, signal }, true);
      const quota = await response.json();
      const { count, cost } = batchEstimate(jobs, graph, quota, !!user, !!retry);
      if (!here(project)) return;
      const description = t('共 {n} 张，使用 {calls} 次图片额度（今日剩余 {left} 次）。', { n: count, calls: jobs.length, left: quota.remaining })
        + (user ? t('预计消耗 {cost} 积分，当前余额 {balance}。', { cost, balance: quota.points }) : '') + t('AI 生成参考图，需人工筛选。');
      if (!await confirmAction(t('确认生成图片？'), description, t('开始生成'), false) || !here(project)) return;
      const taskId = uid();
      const parent = findNode(source)?.data as CanvasData | undefined;
      store.beginRun();
      if (parent && !original) {
        parent.taskId = taskId;
        parent.status = 'running';
        if (selected.length) parent.sceneIds = [...new Set(selected)];
        else delete parent.sceneIds;
        delete parent.error;
      }
      if (retry) { retry.taskId = taskId; retry.status = 'queued'; delete retry.error; }
      let number = 0;
      const slots = jobs.map(job => Array.from({ length: job.params.count }, () => retryId || place(source, job, taskId, ++number, albumId)));
      const dataOf = (id: string): CanvasData => findNode(id)!.data;
      let done = 0;
      function report() { progress.value = t('生成进度 {done} / {count}', { done, count }); }
      report();
      await nextTick();
      if (!here(project)) return;
      // Persist the retry inputs before issuing the first billable request.
      if (!await store.save()) throw new Error(t('画布未保存，已停止生成。'));
      if (!here(project)) return;
      // A legacy single image has no cover node. Claim it before extras append, or 再生成一张 would replace the cover.
      if (hadAlbum && retryNodeId) await claimCover(retryNodeId, albumId, project);
      if (!here(project)) return;
      await runScenes(jobs, signal, async (job, index) => {
        if (!here(project)) return;
        const rows = slots[index].map(dataOf);
        rows.forEach(data => { data.status = 'running'; });
        try {
          const outputs = await executeImages(job, read, signal, status.value.imageMode as ImageEngineMode, user ?? 'guest');
          for (const [i, output] of outputs.entries()) {
            if (!here(project)) return;
            await accept(slots[index][i], rows[i], output, project);
            done++; report();
          }
        } catch {
          if (!here(project)) return;
          for (const data of rows) if (data.status === 'running') {
            data.status = 'failed'; data.error = t('生成失败，请重试。'); done++;
          }
          report();
        }
      });
      if (!here(project)) return;
      const results = slots.flat().map(dataOf);
      const failed = results.filter(row => row.status !== 'success').length;
      if (parent && !keepOriginal) {
        const remaining = retry ? edges.value.filter(e => e.source === source && findNode(e.target)?.data.status === 'failed').length : failed;
        parent.status = remaining ? 'failed' : 'success';
        if (remaining) parent.error = t('有 {n} 张生成失败，可单独重试。', { n: remaining });
        else delete parent.error;
      }
      const unfiled = results.filter(row => row.mediaId && row.error);
      if (unfiled.some(row => row.error === notFiled)) notify(notFiled);
      else if (unfiled.length) notify(t('这组图已有 {n} 张，多出的图片没有再写入。', { n: ALBUM_LIMIT }));
      else notify(t('已生成 {ok} 张，失败 {failed} 张。', { ok: count - failed, failed }));
      store.focus(slots[0][0]);
    } catch (error) {
      if (!here(project)) return;
      const message = error instanceof Error ? error.message : t('请重试。');
      if (store.running.value) {
        for (const { data } of nodes.value) if (data.status === 'running' || data.status === 'queued') {
          data.status = 'failed'; data.error = t('生成中断，请重试。');
        }
      }
      notify(message);
    } finally {
      if (here(project) && store.running.value) store.endRun();
      busy.value = false;
      progress.value = '';
    }
  }
  function retry(id: string) {
    const edge = edges.value.find(e => e.target === id);
    return run(edge?.source || '', [], id);
  }
  return { run, retry, refile, busy, progress };
}
