import { base64Blob, generateImage, mediaOutputs, type ExtractedMedia } from './api';
import { canConnect, mediaIdOK, validParams, type CanvasGraph, type ImageParams } from './canvas';
import { checkImage, storedId } from './canvasStorage';
import { imageDimensions } from './generation';
import { t } from './i18n';
import { referenceImageBlob } from './imageReference';
import { blobFromDataURL, registerStoredBlob } from './mediaStorage';
import type { ImageEngineMode } from './types';

export interface CanvasJob { mediaId: string; prompt: string; params: ImageParams }
export type CanvasOutput = { blob: Blob; url?: string } | { error: string };
type ReadMedia = (id: string) => Promise<Blob>;

function checkedJob(mediaId: unknown, prompt: unknown, params: unknown): CanvasJob {
  if (!mediaIdOK(mediaId)) throw new Error(t('请先上传有效的商品图。'));
  if (typeof prompt !== 'string' || !prompt.trim() || [...prompt].length > 4000) throw new Error(t('请填写 1–4000 个字符的提示词。'));
  if (!validParams(params)) throw new Error(t('请检查生成张数、图片比例和尺寸。'));
  return { mediaId, prompt: prompt.trim(), params: { ...params } };
}

/** Snapshot just the connected inputs, not live node data that may change while queued. */
export function canvasJob(graph: CanvasGraph, generateId: string): CanvasJob {
  const task = graph.nodes.find(node => node.id === generateId);
  const inputs = graph.edges.filter(edge => edge.target === generateId);
  if (task?.type !== 'generate' || inputs.length !== 2 || !inputs.every((edge, i) => canConnect(edge, graph.nodes, inputs.slice(0, i)))) {
    throw new Error(t('请将一个商品图节点和一个提示词节点连接到生成任务。'));
  }
  function source(port: 'product' | 'prompt') {
    const id = inputs.find(edge => edge.targetHandle === port)?.source;
    return graph.nodes.find(node => node.id === id)?.data;
  }
  return checkedJob(source('product')?.mediaId, source('prompt')?.prompt, task.data.params);
}

function storedImage(blob: Blob, id: string): CanvasOutput {
  const url = `/api/media/${id}`;
  registerStoredBlob(blob, url);
  return { blob, url };
}

async function readOutput(item: ExtractedMedia | undefined, readMedia: ReadMedia): Promise<CanvasOutput> {
  if (!item) return { error: t('暂未收到图片，请重试或检查服务连接。') };
  try {
    if (item.base64) return { blob: checkImage(base64Blob(item.base64, item.mime)) };
    if (item.url?.startsWith('data:image/')) return { blob: checkImage(blobFromDataURL(item.url)) };
    // Only a validated same-origin media ID can reach the reader. Never fetch a provider URL.
    const id = storedId(item.url || '');
    return storedImage(checkImage(await readMedia(id)), id);
  } catch {
    return { error: t('返回的图片无效或无法读取，请重试。') };
  }
}

function failedItem(item: unknown) {
  if (!item || typeof item !== 'object') return false;
  return ('error' in item && !!item.error) || ('status' in item && item.status === 'failed');
}

async function readBatch(response: Response, count: number, readMedia: ReadMedia, signal: AbortSignal): Promise<CanvasOutput[]> {
  if (response.headers.get('content-type')?.toLowerCase().includes('json')) {
    const json = await response.json();
    signal.throwIfAborted();
    // mediaOutputs normally filters empty rows. Decode batch rows separately so a
    // failed item in the middle doesn't move a later success into its retry slot.
    const rows = [json?.data, json?.output, json].find(Array.isArray);
    const items = rows ? rows.slice(0, count).map((row: unknown) => {
      if (!row || failedItem(row)) return undefined;
      return mediaOutputs({ data: [row] }, 'image')[0];
    }) : failedItem(json) ? [] : mediaOutputs(json, 'image');
    return Promise.all(Array.from({ length: count }, (_, i) => readOutput(items[i], readMedia)));
  }
  const blob = await response.blob();
  const mime = blob.type.split(';')[0];
  const image = checkImage(blob.slice(0, blob.size, mime === 'application/octet-stream' ? 'image/png' : mime));
  const outputs: CanvasOutput[] = [{ blob: image }];
  const url = response.headers.get('x-olai-media-url');
  if (url) {
    try { outputs[0] = storedImage(image, storedId(url)); } catch { /* Keep the image without an invalid handle. */ }
  }
  while (outputs.length < count) outputs.push({ error: t('暂未收到图片，请重试或检查服务连接。') });
  return outputs;
}

/** One generation POST. Ordinary failures occupy their requested slots; cancellation propagates. */
export async function executeImages(job: CanvasJob, readMedia: ReadMedia, signal: AbortSignal, mode: ImageEngineMode = 'auto', expectedUser?: string): Promise<CanvasOutput[]> {
  signal.throwIfAborted();
  const { mediaId, prompt, params: { count, aspectRatio, size } } = checkedJob(job.mediaId, job.prompt, job.params);
  const failed = (error: string) => Array.from({ length: count }, () => ({ error }));
  let reference: Blob;
  try {
    const source = checkImage(await readMedia(mediaId));
    signal.throwIfAborted();
    reference = checkImage(await referenceImageBlob(source));
  } catch {
    signal.throwIfAborted();
    return failed(t('无法读取商品图，请重新上传。'));
  }
  signal.throwIfAborted();
  // buildImage accepts at most 12 MiB per encoded reference and no BMP data URLs.
  if (reference.type === 'image/bmp' || 13 + reference.type.length + 4 * Math.ceil(reference.size / 3) > 12 * 1024 * 1024) {
    return failed(t('商品图格式不支持或文件过大，请更换图片。'));
  }
  try {
    const response = await generateImage({
      prompt, mode, n: count, aspectRatio, imageSize: size, size: imageDimensions(aspectRatio, size),
      referenceImages: [reference], signal, expectedUser,
    });
    const outputs = await readBatch(response, count, readMedia, signal);
    signal.throwIfAborted();
    return outputs;
  } catch (error) {
    signal.throwIfAborted();
    // Error messages can contain request bodies, URLs or upstream diagnostics. Persist only local text.
    const status = error instanceof Error && 'status' in error ? error.status : undefined;
    if (status === 429) return failed(t('上游创作服务额度已用完或请求受限，请稍后重试。'));
    if (status === 402) return failed(t('积分不足，无法生成图片。'));
    if (status === 409) return failed(t('账号已切换，请重新加载。'));
    return failed(t('创作服务暂时无法完成请求，请重试或检查服务连接。'));
  }
}
