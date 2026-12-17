<template>
  <div class="film-canvas">
    <div class="film-toolbar">
      <button type="button" @click="add('image')"><ImageIcon :size="15" />{{ tIn('workflow', '添加图片') }}</button>
      <button type="button" @click="add('video')"><VideoIcon :size="15" />{{ tIn('workflow', '添加视频') }}</button>
      <button type="button" @click="add('text')"><Type :size="15" />{{ tIn('workflow', '添加文本') }}</button>
      <button type="button" @click="pickFile">{{ t('导入 JSON') }}</button>
      <button type="button" @click="exportGraph">{{ t('导出 JSON') }}</button>
      <input ref="fileInput" class="wf-sr-only" type="file" accept="application/json,.json" @change="importFile" />
      <input ref="mediaInput" class="wf-sr-only" type="file" :accept="mediaAccept" @change="attachLocal" />
      <span class="film-toolbar-note">{{ t('连线表示参考。一次只生成选中的节点，结果写回这个节点。') }}</span>
    </div>

    <div class="film-workspace">
      <div
        ref="stageEl"
        class="film-stage"
        @pointerdown="startPan"
        @wheel.prevent="onWheel"
      >
        <div class="film-world" :style="worldStyle">
          <svg class="film-wires">
            <line
              v-for="edge in graph.edges"
              :key="edge.id"
              :x1="anchor(edge.from).x"
              :y1="anchor(edge.from).y"
              :x2="anchor(edge.to, true).x"
              :y2="anchor(edge.to, true).y"
            />
            <line v-if="draft" :x1="draft.x1" :y1="draft.y1" :x2="draft.x2" :y2="draft.y2" class="is-draft" />
          </svg>
          <p v-if="!graph.nodes.length" class="film-empty">{{ t('还没有节点。先添加图片、视频或文本。') }}</p>
          <article
            v-for="node in graph.nodes"
            :key="node.id"
            class="film-node"
            :data-node-id="node.id"
            :class="[`is-${node.kind}`, { 'is-selected': node.id === selectedId, 'is-running': node.status === 'running' }]"
            :style="{ left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px` }"
            @pointerdown.stop="startDrag(node, $event)"
          >
            <header>
              <strong>{{ node.title }}</strong>
              <button type="button" :aria-label="t('从这里连出')" @pointerdown.stop="startConnect(node, $event)"><Plus :size="14" /></button>
            </header>
            <div class="film-preview">
              <img v-if="node.kind === 'image' && preview(node)" :src="preview(node)" :alt="node.title" />
              <video v-else-if="(node.kind === 'video' || node.kind === 'film') && preview(node)" :src="preview(node)" controls />
              <p v-else-if="node.kind === 'text'">{{ node.content || node.prompt }}</p>
              <span v-else>{{ kindLabel(node.kind) }}</span>
            </div>
            <p v-if="node.status === 'failed' && node.error" class="film-error">{{ node.error }}</p>
          </article>
        </div>
      </div>

      <aside class="film-inspector">
        <template v-if="selected">
          <label>{{ t('名称') }}<input v-model="selected.title" maxlength="120" @change="commit" /></label>
          <label>{{ t('提示词') }}<textarea v-model="selected.prompt" rows="5" maxlength="8000" @change="commit" /></label>
          <p v-if="selected.kind === 'film'" class="film-hint">{{ t('成片由连入的分镜在本机拼接，不单独生成。') }}</p>
          <label v-if="selected.kind === 'text'">{{ t('正文') }}<textarea v-model="selected.content" rows="6" maxlength="8000" @change="commit" /></label>
          <p v-if="selected.kind === 'text'" class="film-hint">{{ t('连入的文本会拼进下游提示词。') }}</p>
          <label v-if="selected.kind !== 'text'">{{ t('比例') }}
            <Select :model-value="selected.params.ratio || '9:16'" :aria-label="t('比例')" :options="ratioOptions" @update:model-value="setParam('ratio', $event)" />
          </label>
          <label v-if="selected.kind === 'image'">{{ t('清晰度') }}
            <Select :model-value="selected.params.imageSize || '1K'" :aria-label="t('清晰度')" :options="sizeOptions" @update:model-value="setParam('imageSize', $event)" />
          </label>
          <label v-if="selected.kind === 'video'">{{ t('时长（秒）') }}
            <input :value="selected.params.duration ?? 4" type="number" min="1" max="600" step="1" @change="setDuration" />
          </label>
          <label v-if="selected.kind === 'video'">{{ t('清晰度') }}
            <Select :model-value="selected.params.resolution || '720p'" :aria-label="t('清晰度')" :options="resolutionOptions" @update:model-value="setParam('resolution', $event)" />
          </label>
          <div class="film-refs">
            <span>{{ t('参考') }}</span>
            <p v-if="!incoming.length">{{ t('没有连入。') }}</p>
            <p v-for="ref in incoming" :key="ref.node.id"><code>{{ ref.token }}</code> {{ ref.node.title }}</p>
          </div>
          <p v-if="notice" class="film-notice">{{ notice }}</p>
          <p v-if="selected.error" class="film-error">{{ selected.error }}</p>
          <div class="film-actions">
            <button v-if="selected.kind !== 'text' && selected.kind !== 'film'" type="button" :disabled="running || uploading" @click="pickMedia">{{ uploading ? t('正在上传媒体') : t('选择本机文件') }}</button>
            <button v-if="selected.kind !== 'film'" type="button" class="workflow-action-primary" :disabled="running || uploading" @click="runSelected">{{ running ? t('生成中') : t('生成这个节点') }}</button>
            <button v-if="running" type="button" @click="cancelRun">{{ t('取消') }}</button>
            <button v-if="selected.mediaBlob || selected.mediaUrl" type="button" @click="downloadSelected">{{ t('下载') }}</button>
            <button type="button" class="wf-danger-button" @click="removeSelected">{{ t('删除节点') }}</button>
          </div>
        </template>
        <p v-else class="film-hint">{{ t('点一个节点查看和编辑。') }}</p>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import { Image as ImageIcon, Plus, Type, Video as VideoIcon } from 'lucide-vue-next';
import Select from './ui/Select.vue';
import { generateImage, generateVideo, mediaOutputs, publicServiceError, request, videoContent } from '../lib/api';
import {
  FILM_IMAGE_RATIOS, FILM_IMAGE_SIZES, FILM_VIDEO_RATIOS, FILM_VIDEO_RESOLUTIONS,
  connectFilm, createFilmNode, exportFilmGraph, filmRefs, importFilmGraph,
  planFilmGeneration, removeFilmNode,
  type FilmCanvasProject, type FilmNode, type FilmNodeKind, type FilmVideoMode,
} from '../lib/filmCanvas';
import { isStoredMedia, registerStoredBlob, uploadMedia } from '../lib/mediaStorage';
import { account } from '../composables/studio';
import { downloadBlob, notify } from '../composables/ui';
import { t, tIn } from '../lib/i18n';

const props = defineProps<{ project: FilmCanvasProject; videoMode: FilmVideoMode }>();
const emit = defineEmits<{ change: [project: FilmCanvasProject] }>();

const graph = reactive({ nodes: props.project.nodes.map(node => ({ ...node, params: { ...node.params } })), edges: props.project.edges.map(edge => ({ ...edge })) });
const selectedId = ref(graph.nodes[0]?.id || '');
const notice = ref('');
const running = ref(false);
const IMAGE_FILES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'];
const VIDEO_FILES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];
const FILE_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
};
function localMedia(file: File, allowed: string[]): Blob | null {
  const declared = file.type.toLowerCase().split(';')[0].trim();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = declared && declared !== 'application/octet-stream' ? declared : FILE_EXT[ext] || '';
  if (!allowed.includes(mime)) return null;
  return declared === mime ? file : new File([file], file.name || 'media', { type: mime });
}
const fileInput = ref<HTMLInputElement | null>(null);
const mediaInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const stageEl = ref<HTMLElement | null>(null);
const view = reactive({ x: 40, y: 40, scale: 1 });
const draft = ref<{ from: string; x1: number; y1: number; x2: number; y2: number } | null>(null);
const objectUrls = new Map<string, string>();
const pendingFiles = new Map<string, Blob>();
let runController: AbortController | null = null;

const selected = computed(() => graph.nodes.find(node => node.id === selectedId.value) || null);
const incoming = computed(() => selected.value ? filmRefs(graph.nodes, graph.edges, selected.value.id) : []);
const worldStyle = computed(() => ({ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }));
const ratioOptions = computed(() => (selected.value?.kind === 'video' || selected.value?.kind === 'film' ? FILM_VIDEO_RATIOS : FILM_IMAGE_RATIOS).map(value => ({ value, label: value })));
const sizeOptions = FILM_IMAGE_SIZES.map(value => ({ value, label: value }));
const resolutionOptions = FILM_VIDEO_RESOLUTIONS.map(value => ({ value, label: value }));
const mediaAccept = computed(() => (selected.value?.kind === 'video' ? VIDEO_FILES : IMAGE_FILES).join(','));
let alive = true;

function kindLabel(kind: FilmNodeKind) {
  if (kind === 'image') return tIn('workflow', '图片');
  if (kind === 'video') return tIn('workflow', '视频');
  if (kind === 'film') return tIn('workflow', '成片');
  return tIn('workflow', '文本');
}
function commit() {
  emit('change', { ...props.project, nodes: graph.nodes.map(copyNode), edges: graph.edges.map(edge => ({ ...edge })) });
}
function copyNode(node: FilmNode): FilmNode {
  const copy = { ...node, params: { ...node.params } };
  return copy;
}
function preview(node: FilmNode) {
  const blob = pendingFiles.get(node.id) || node.mediaBlob;
  if (blob) {
    const current = objectUrls.get(node.id);
    if (current) return current;
    const url = URL.createObjectURL(blob);
    objectUrls.set(node.id, url);
    return url;
  }
  return node.mediaUrl || '';
}
function anchor(id: string, incomingEdge = false) {
  const node = graph.nodes.find(item => item.id === id);
  if (!node) return { x: 0, y: 0 };
  return { x: incomingEdge ? node.x : node.x + node.width, y: node.y + 28 };
}
function stagePoint(event: PointerEvent) {
  const rect = stageEl.value?.getBoundingClientRect();
  const left = rect?.left || 0;
  const top = rect?.top || 0;
  return { x: (event.clientX - left - view.x) / view.scale, y: (event.clientY - top - view.y) / view.scale };
}
function add(kind: FilmNodeKind) {
  const point = stagePoint({ clientX: (stageEl.value?.getBoundingClientRect().left || 0) + 160, clientY: (stageEl.value?.getBoundingClientRect().top || 0) + 120 } as PointerEvent);
  const node = createFilmNode(kind, point.x + graph.nodes.length * 24, point.y + graph.nodes.length * 16);
  graph.nodes.push(node);
  selectedId.value = node.id;
  notice.value = '';
  commit();
}
function setParam(key: 'ratio' | 'imageSize' | 'resolution', value: string) {
  if (!selected.value) return;
  selected.value.params = { ...selected.value.params, [key]: value };
  commit();
}
function setDuration(event: Event) {
  const node = selected.value;
  if (!node) return;
  const duration = Number((event.target as HTMLInputElement).value);
  if (!Number.isInteger(duration) || duration < 1 || duration > 600) {
    (event.target as HTMLInputElement).value = String(node.params.duration ?? 4);
    return;
  }
  node.params = { ...node.params, duration };
  commit();
}
function removeSelected() {
  if (!selected.value) return;
  const next = removeFilmNode(graph, selected.value.id);
  graph.nodes.splice(0, graph.nodes.length, ...next.nodes);
  graph.edges.splice(0, graph.edges.length, ...next.edges);
  selectedId.value = graph.nodes[0]?.id || '';
  commit();
}
function startDrag(node: FilmNode, event: PointerEvent) {
  if ((event.target as HTMLElement).closest('button, video')) return;
  selectedId.value = node.id;
  notice.value = '';
  const origin = stagePoint(event);
  const start = { x: node.x, y: node.y };
  const move = (next: PointerEvent) => {
    const point = stagePoint(next);
    node.x = Math.min(100000, Math.max(-100000, Math.round(start.x + point.x - origin.x)));
    node.y = Math.min(100000, Math.max(-100000, Math.round(start.y + point.y - origin.y)));
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    commit();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
}
function startConnect(node: FilmNode, event: PointerEvent) {
  const from = anchor(node.id);
  draft.value = { from: node.id, x1: from.x, y1: from.y, x2: from.x, y2: from.y };
  const move = (next: PointerEvent) => {
    const point = stagePoint(next);
    if (draft.value) { draft.value.x2 = point.x; draft.value.y2 = point.y; }
  };
  const stop = (next: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    const target = document.elementFromPoint(next.clientX, next.clientY)?.closest('.film-node') as HTMLElement | null;
    const to = graph.nodes.find(item => target && item.id === target.dataset.nodeId)?.id;
    if (to) graph.edges.splice(0, graph.edges.length, ...connectFilm(graph.edges, node.id, to));
    draft.value = null;
    commit();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
}
function startPan(event: PointerEvent) {
  if ((event.target as HTMLElement).closest('.film-node')) return;
  selectedId.value = '';
  const origin = { x: event.clientX, y: event.clientY, viewX: view.x, viewY: view.y };
  const move = (next: PointerEvent) => {
    view.x = origin.viewX + next.clientX - origin.x;
    view.y = origin.viewY + next.clientY - origin.y;
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
}
function onWheel(event: WheelEvent) {
  const next = Math.min(2.4, Math.max(0.3, view.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
  view.scale = next;
}
function pickFile() { fileInput.value?.click(); }
function pickMedia() { mediaInput.value?.click(); }
function releasePreview(nodeId: string, previousObject?: string) {
  pendingFiles.delete(nodeId);
  const created = objectUrls.get(nodeId);
  if (created) URL.revokeObjectURL(created);
  objectUrls.delete(nodeId);
  if (previousObject && previousObject !== created) URL.revokeObjectURL(previousObject);
}
async function attachLocal(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const node = selected.value;
  if (!file || !node || node.kind === 'text' || running.value || uploading.value) return;
  const allowed = node.kind === 'image' ? IMAGE_FILES : VIDEO_FILES;
  if (!file.size) {
    notify(t('媒体为空或超过大小限制。'));
    return;
  }
  const payload = localMedia(file, allowed);
  if (!payload) {
    notify(t('不支持此媒体类型。'));
    return;
  }
  if (account.value.mediaStorage !== 'oss') {
    notify(t('画布媒体还在浏览器里，当前没有对象存储，无法保存。'));
    return;
  }
  const previousObject = objectUrls.get(node.id);
  objectUrls.delete(node.id);
  pendingFiles.set(node.id, payload);
  uploading.value = true;
  try {
    const handle = await uploadMedia(payload, `${props.project.id}-${node.id}-media`, account.value.user?.id || null);
    if (!alive || !graph.nodes.some(item => item.id === node.id)) {
      releasePreview(node.id, previousObject);
      return;
    }
    registerStoredBlob(payload, handle);
    pendingFiles.delete(node.id);
    if (previousObject) URL.revokeObjectURL(previousObject);
    node.mediaBlob = payload;
    node.mediaUrl = handle;
    node.error = '';
    if (node.status === 'failed') node.status = 'idle';
    commit();
  } catch (error) {
    if (alive && graph.nodes.some(item => item.id === node.id)) {
      const created = objectUrls.get(node.id);
      if (created && created !== previousObject) URL.revokeObjectURL(created);
      pendingFiles.delete(node.id);
      if (previousObject) objectUrls.set(node.id, previousObject);
      else objectUrls.delete(node.id);
    } else {
      releasePreview(node.id, previousObject);
    }
    if (!alive) return;
    const message = error instanceof Error ? error.message : '';
    notify(message ? publicServiceError(message) : t('媒体存储接口返回的数据无效。'));
  } finally {
    if (alive) uploading.value = false;
  }
}
async function importFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  (event.target as HTMLInputElement).value = '';
  if (!file) return;
  try {
    const next = importFilmGraph(JSON.parse(await file.text()));
    graph.nodes.splice(0, graph.nodes.length, ...next.nodes);
    graph.edges.splice(0, graph.edges.length, ...next.edges);
    selectedId.value = graph.nodes[0]?.id || '';
    commit();
  } catch (error) {
    notify(error instanceof Error ? error.message : t('画布 JSON 无效。'));
  }
}
function exportGraph() {
  const blob = new Blob([JSON.stringify(exportFilmGraph(graph), null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${props.project.title || 'canvas'}.json`);
}
async function fetchStored(url: string): Promise<Blob> {
  const response = await fetch(url, { credentials: 'same-origin', signal: runController?.signal });
  if (!response.ok) throw new Error(t('短片媒体读取失败，请重新同步后重试。'));
  const blob = await response.blob();
  registerStoredBlob(blob, url);
  return blob;
}
async function importRemote(source: string, attachmentId: string): Promise<string> {
  const response = await fetch('/api/media/import', {
    method: 'POST', credentials: 'same-origin', signal: runController?.signal,
    headers: { 'Content-Type': 'application/json', 'X-Olai-User': account.value.user?.id || 'guest' },
    body: JSON.stringify({ url: source, attachmentId }),
  });
  const body = await response.json().catch(() => ({}));
  const url = body?.url;
  if (!response.ok || !isStoredMedia(url)) throw new Error(body?.error?.message || t('媒体上传失败（HTTP {status}）。', { status: response.status }));
  return url;
}
async function mediaBlobOf(node: FilmNode): Promise<Blob> {
  if (node.mediaBlob) return node.mediaBlob;
  const source = node.mediaUrl || '';
  if (!source) throw new Error(t('「{title}」还没有图片。', { title: node.title }));
  if (/^data:/i.test(source)) return dataURLToBlob(source);
  if (isStoredMedia(source)) return fetchStored(source);
  if (!/^https?:\/\//i.test(source) || source.length > 2000 || /[\s?#]/.test(source)) throw new Error(t('短片画布媒体地址无效。'));
  const handle = await importRemote(source, `${props.project.id}-${node.id}-media`);
  node.mediaUrl = handle;
  if (!running.value) commit();
  return fetchStored(handle);
}
function cancelRun() {
  runController?.abort();
}
async function runSelected() {
  const node = selected.value;
  if (!node || running.value || uploading.value) return;
  const plan = planFilmGeneration(node, graph.nodes, graph.edges, props.videoMode);
  notice.value = plan.ok && plan.kind !== 'video' ? plan.notice || '' : '';
  if (!plan.ok) {
    node.status = 'failed';
    node.error = plan.reason;
    commit();
    return;
  }
  running.value = true;
  node.status = 'running';
  node.error = '';
  runController = new AbortController();
  commit();
  try {
    if (plan.kind === 'image') {
      const references = await Promise.all(plan.references.map(mediaBlobOf));
      const response = await generateImage({ prompt: plan.prompt, aspectRatio: plan.ratio, imageSize: plan.imageSize, referenceImages: references, signal: runController.signal });
      const outputs = mediaOutputs(await response.json(), 'image');
      if (!outputs[0]) throw new Error(t('没有生成图片。'));
      await storeResult(node, await outputBlob(outputs[0]));
    } else if (plan.kind === 'video') {
      const frame = plan.frame ? await mediaBlobOf(plan.frame) : undefined;
      const response = await generateVideo({
        prompt: plan.prompt,
        options: { aspect_ratio: plan.ratio, seconds: plan.seconds, resolution: plan.resolution },
        inputImage: frame,
        signal: runController.signal,
      });
      const blob = props.videoMode === 'task' ? await pollVideo(await response.json()) : await chatVideo(await response.json());
      await storeResult(node, blob);
    } else {
      const response = await request('chat/completions', {
        method: 'POST', signal: runController.signal,
        body: JSON.stringify({ action: 'chat', messages: [{ role: 'user', content: plan.prompt }] }),
      });
      const content = (await response.json()).choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new Error(t('没有生成文本。'));
      node.content = content;
      node.status = 'success';
      node.error = '';
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') node.status = 'idle';
    else {
      node.status = 'failed';
      node.error = publicServiceError(error?.message || t('生成失败'));
    }
  } finally {
    running.value = false;
    runController = null;
    commit();
  }
}
async function outputBlob(output: { url?: string; base64?: string; mime: string }) {
  if (output.base64) return base64ToBlob(output.base64, output.mime);
  if (!output.url) throw new Error(t('没有生成图片。'));
  if (output.url.startsWith('data:')) return dataURLToBlob(output.url);
  if (isStoredMedia(output.url)) return fetchStored(output.url);
  return fetchStored(await importRemote(output.url, `${props.project.id}-${selected.value?.id || 'node'}-out`));
}
async function chatVideo(json: any) {
  const outputs = mediaOutputs(json, 'video');
  if (!outputs[0]) throw new Error(t('没有生成视频。'));
  return outputBlob(outputs[0]);
}
async function pollVideo(task: { id?: string; error?: { message?: string } }) {
  if (!task.id) throw new Error(t('未返回视频任务 ID'));
  for (let attempt = 0; attempt < 120; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    if (runController?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const response = await request(`videos/${encodeURIComponent(task.id)}`, { signal: runController?.signal });
    const next = await response.json();
    if (next.status === 'completed') return videoContent(task.id, runController?.signal);
    if (next.status === 'failed' || next.status === 'cancelled') throw new Error(next.error?.message || t('视频生成失败'));
  }
  throw new Error(t('视频生成超时'));
}
async function storeResult(node: FilmNode, blob: Blob) {
  const previous = objectUrls.get(node.id);
  if (previous) URL.revokeObjectURL(previous);
  objectUrls.delete(node.id);
  node.mediaBlob = blob;
  node.mediaUrl = await uploadMedia(blob, `${props.project.id}-${node.id}-media`, account.value.user?.id || null);
  node.status = 'success';
  node.error = '';
}
async function downloadSelected() {
  const node = selected.value;
  if (!node) return;
  try {
    const blob = node.mediaBlob || (node.mediaUrl ? await mediaBlobOf(node) : null);
    if (!blob) { notify(t('这个节点没有可下载的文件。')); return; }
    const extension = blob.type.includes('png') ? 'png' : blob.type.includes('webm') ? 'webm' : blob.type.startsWith('video/') ? 'mp4' : 'bin';
    downloadBlob(blob, `${node.title}.${extension}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    notify(publicServiceError(message || t('短片媒体读取失败，请重新同步后重试。')));
  }
}
function base64ToBlob(data: string, mime: string) {
  const binary = atob(data.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}
function dataURLToBlob(source: string) {
  const comma = source.indexOf(',');
  const mime = source.slice(5, comma).split(';')[0];
  return base64ToBlob(source.slice(comma + 1), mime);
}

onBeforeUnmount(() => {
  alive = false;
  runController?.abort();
  pendingFiles.clear();
  objectUrls.forEach(url => URL.revokeObjectURL(url));
});
</script>
