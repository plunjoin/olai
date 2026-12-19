<template>
  <Teleport to="body">
    <dialog ref="dialog" class="canvas-export workspace-redesign" :aria-labelledby="headingId"
      @keydown.stop @keyup.stop @click.self="dialog?.close()" @cancel.prevent="dialog?.close()" @close="close">
      <header>
        <h2 :id="headingId">{{ t('导出图片') }}</h2>
        <button type="button" class="export-close" autofocus :aria-label="t('关闭图片导出')" @click="dialog?.close()">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>
      <div class="export-content">
        <h3>{{ title }}</h3>
        <p v-if="!rows.length" role="status">{{ t('没有可导出的图片。') }}</p>
        <ol v-else>
          <li v-for="(row, index) in rows" :key="row.id">
            <div class="export-thumbnail" :aria-busy="row.state === 'loading'">
              <!-- The thumbnail and its fallback stay mounted together. Vue records
                   every component under the open Teleport block and later patches
                   that list by position, so a branch that appears only after loading
                   gets paired with a vnode that was never mounted. -->
              <img v-show="row.url" :key="row.url" :src="row.url || undefined" :alt="row.title" @error="imageFailed(row, $event)" />
              <ImageOff v-show="!row.url && row.state === 'failed'" :size="22" aria-hidden="true" />
            </div>
            <div>
              <h4>{{ index + 1 }}. {{ row.title }}</h4>
              <p v-show="row.state === 'loading'" role="status">{{ t('图片加载中…') }}</p>
              <div v-show="row.state === 'failed'" class="export-actions">
                <span role="alert">{{ t('图片加载失败') }}</span>
                <button type="button" @click="load(row)">{{ t('重试') }}</button>
              </div>
              <div v-show="row.state === 'ready'" class="export-actions">
                <button type="button" @click="download(row)">
                  <Download :size="15" aria-hidden="true" />{{ t('下载原图') }}
                </button>
                <button type="button" aria-live="polite" @blur="row.copied = undefined" @click="copy(row, 'id')">
                  {{ row.copied === 'id' ? t('已复制') : t('复制媒体 ID') }}
                </button>
                <button v-show="!row.mediaId.startsWith('local_')" type="button" aria-live="polite" @blur="row.copied = undefined" @click="copy(row, 'link')">
                  {{ row.copied === 'link' ? t('已复制') : t('复制媒体链接') }}
                </button>
                <label v-show="row.manual" role="status">
                  {{ t('复制失败，请手动选择文本复制。') }}
                  <input readonly :value="row.manual" @focus="($event.target as HTMLInputElement).select()" />
                </label>
              </div>
            </div>
          </li>
        </ol>
      </div>
      <footer v-show="rows.length">
        <p role="status">{{ status }}</p>
        <button type="button" class="export-print" :disabled="!ready" @click="printImages">
          <Printer :size="16" aria-hidden="true" />{{ t('打印 / 另存为 PDF') }}
        </button>
      </footer>
    </dialog>

    <!-- A modal is in the fixed top layer. Print in normal page flow instead,
         and gate printing on these actual images, not just the blob reads. -->
    <section v-show="rows.length" class="canvas-print-list" aria-hidden="true">
      <h1>{{ title }}</h1>
      <p v-show="!ready">{{ status }}</p>
      <figure v-for="(row, index) in rows" v-show="ready" :key="row.id">
        <figcaption>{{ index + 1 }}. {{ row.title }}</figcaption>
        <img v-show="row.url" :key="row.url" :src="row.url || undefined" :alt="row.title" loading="eager"
          @load="imageLoaded(row, $event)" @error="imageFailed(row, $event)" />
      </figure>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue';
import { Download, ImageOff, Printer, X } from 'lucide-vue-next';
import { downloadBlob, notify } from '../../composables/ui';
import { t } from '../../lib/i18n';
import { lockBodyScroll } from '../../lib/scrollLock';
import { canvases } from '../../lib/storage';

type Item = { id: string; mediaId: string; title: string };
type Row = Item & {
  user: string | null;
  state: 'loading' | 'failed' | 'ready';
  url: string;
  blob?: Blob;
  copied?: 'id' | 'link';
  manual?: string;
};
const props = defineProps<{ items: Item[]; user: string | null; title: string }>();
const emit = defineEmits<{ close: [] }>();
const headingId = useId();
const dialog = ref<HTMLDialogElement | null>(null);
const rows = ref<Row[]>([]);
const ready = computed(() => rows.value.length > 0 && rows.value.every(row => row.state === 'ready'));
const status = computed(() => {
  if (ready.value) return t('在打印窗口中选择“另存为 PDF”。');
  if (rows.value.some(row => row.state === 'failed')) return t('请重试加载失败的图片，全部加载后才能打印。');
  return t('已加载 {done} / {total} 张图片', { done: rows.value.filter(row => row.state === 'ready').length, total: rows.value.length });
});
let releaseScroll: (() => void) | undefined;
let stopWatching: (() => void) | undefined;

onMounted(() => {
  dialog.value?.showModal();
  releaseScroll = lockBodyScroll();
  stopWatching = watch([() => props.items, () => props.user], syncRows, { immediate: true, deep: true });
});
onBeforeUnmount(dispose);
function dispose() {
  stopWatching?.();
  releaseScroll?.();
  rows.value.forEach(releaseImage);
  rows.value = [];
}
function close() {
  dispose();
  emit('close');
}
function releaseImage(row: Row) {
  if (row.url) URL.revokeObjectURL(row.url);
  row.url = '';
  row.blob = undefined;
}
function syncRows() {
  const previous = new Map(rows.value.map(row => [row.id, row]));
  const pending: Row[] = [];
  rows.value = props.items.map(item => {
    const title = item.title.trim() || t('图片');
    const row = previous.get(item.id);
    if (row && row.user === props.user && row.mediaId === item.mediaId) {
      previous.delete(item.id);
      row.title = title;
      return row;
    }
    const next = reactive<Row>({ ...item, title, user: props.user, state: 'loading', url: '' });
    pending.push(next);
    return next;
  });
  previous.forEach(releaseImage);
  pending.forEach(row => void load(row));
}
async function load(row: Row) {
  row.state = 'loading';
  try {
    const blob = await canvases.readMedia(row.mediaId, row.user);
    if (!rows.value.includes(row)) return;
    row.url = URL.createObjectURL(blob);
    row.blob = blob;
  } catch {
    if (rows.value.includes(row)) row.state = 'failed';
  }
}
function imageLoaded(row: Row, event: Event) {
  if ((event.currentTarget as HTMLImageElement).src === row.url) row.state = 'ready';
}
function imageFailed(row: Row, event: Event) {
  if ((event.currentTarget as HTMLImageElement).src !== row.url) return;
  releaseImage(row);
  row.state = 'failed';
}
function download(row: Row) {
  if (!row.blob) return;
  const name = row.blob instanceof File && row.blob.name || row.title;
  const base = name.replace(/\.(jpe?g|png|webp|avif|bmp|gif)$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  const ext = row.blob.type.slice(6).replace('jpeg', 'jpg');
  try { downloadBlob(row.blob, `${base || row.mediaId}.${ext}`); }
  catch { notify(t('图片下载失败，请重试。')); }
}
async function copy(row: Row, kind: 'id' | 'link') {
  if (kind === 'link' && row.mediaId.startsWith('local_')) return;
  const text = kind === 'id' ? row.mediaId : `${location.origin}/api/media/${row.mediaId}`;
  row.manual = row.copied = undefined;
  try {
    await navigator.clipboard.writeText(text);
    row.copied = kind;
  } catch { row.manual = text; }
}
function printImages() {
  if (ready.value) window.print();
}
</script>

<style scoped>
.canvas-export {
  width: min(720px, 100vw - 24px); max-width: none; max-height: calc(100dvh - 24px); margin: auto; padding: 0;
  border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-surface);
  color: var(--text-primary); box-shadow: 0 18px 64px #25262826; overscroll-behavior: contain;
}
.canvas-export[open] { display: flex; flex-direction: column; }
.canvas-export::backdrop { background: #181c2780; }
.canvas-export header, .canvas-export footer, .export-actions { display: flex; align-items: center; gap: 8px; }
.canvas-export header, .canvas-export footer { justify-content: space-between; flex: none; }
.canvas-export header { padding: 6px 8px 6px 20px; border-bottom: 1px solid var(--border-color); }
.canvas-export footer { flex-wrap: wrap; padding: 12px 20px; border-top: 1px solid var(--border-color); }
.canvas-export h2 { font-size: 18px; }
.canvas-export h3 { font-size: 16px; }
.canvas-export h4 { margin-bottom: 8px; font-size: 14px; font-weight: 600; }
.canvas-export p { color: var(--text-secondary); font-size: 13px; }
.export-content { padding: 18px 20px; overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
.export-content ol { list-style: none; }
.export-content li { display: grid; align-items: center; grid-template-columns: 108px minmax(0, 1fr); gap: 16px; padding: 16px 0; }
.export-content li + li { border-top: 1px solid var(--border-subtle); }
.export-content li:last-child { padding-bottom: 0; }
.export-thumbnail { display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; height: 92px; background: var(--bg-subtle); color: var(--text-secondary); border-radius: var(--radius-sm); }
.export-thumbnail img { display: block; width: 100%; height: 92px; object-fit: contain; grid-area: 1 / 1; }
.export-thumbnail svg { grid-area: 1 / 1; }
.export-actions { flex-wrap: wrap; font-size: 13px; }
.export-actions label { width: 100%; }
.export-actions input { width: 100%; padding: 8px; font-size: 16px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.canvas-export button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 6px 10px;
  border: 1px solid var(--border-color); border-radius: var(--radius-sm); background: var(--bg-surface);
  color: var(--text-primary); font: inherit; font-weight: 500; cursor: pointer;
}
.canvas-export button:enabled:hover { background: var(--bg-hover); }
.canvas-export button:disabled { opacity: .45; cursor: default; }
.canvas-export :focus-visible { outline: 2px solid var(--accent-blue); outline-offset: 2px; }
.canvas-export .export-close { width: 44px; height: 44px; border: none; }
.canvas-export .export-print { min-height: 44px; padding-inline: 16px; background: var(--accent-blue); color: white; border: none; }
.canvas-export .export-print:enabled:hover { background: #284cb6; }
@media (max-width: 640px) {
  .canvas-export header { padding-left: 12px; }
  .canvas-export footer, .export-content { padding: 12px; }
  .export-content li { grid-template-columns: 72px minmax(0, 1fr); gap: 12px; }
  .export-thumbnail, .export-thumbnail img { height: 72px; }
  .canvas-export button { min-height: 44px; }
  .canvas-export .export-print { width: 100%; }
}
.canvas-print-list { display: none; }
@media print {
  :global(body:has(> .canvas-print-list) > :not(.canvas-print-list)) { display: none !important; }
  :global(body:has(> .canvas-print-list)) { height: auto !important; overflow: visible !important; background: white; }
  .canvas-export::backdrop { display: none; }
  .canvas-print-list { display: block; color: black; overflow-wrap: anywhere; }
  .canvas-print-list h1 { font-size: 18pt; line-height: 1.3; break-after: avoid; }
  .canvas-print-list figure { margin: 0; padding-top: 6mm; break-inside: avoid; }
  .canvas-print-list figcaption { margin-bottom: 3mm; font-size: 12pt; line-height: 1.4; break-after: avoid; }
  .canvas-print-list img { display: block; margin: auto; max-width: 100%; max-height: 65vh; width: auto; height: auto; object-fit: contain; }
}
</style>
