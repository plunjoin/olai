<template>
  <button type="button" class="canvas-thumbnail nodrag nopan" :disabled="state === 'loading'"
    :aria-busy="state === 'loading'" :aria-haspopup="state === 'ready' ? 'dialog' : undefined"
    :aria-label="state === 'ready' ? t('预览原图：{title}', { title: label }) : undefined"
    @click.stop="activate" @dblclick.stop @keydown.stop @keyup.stop>
    <img v-if="url" :key="url" v-show="state === 'ready'" :src="url" :alt="label" draggable="false"
      @load="onImageEvent" @error="onImageEvent" />
    <span v-if="state === 'loading'" role="status">{{ t('图片加载中…') }}</span>
    <span v-else-if="state === 'failed'" role="status">
      {{ t('图片加载失败') }}<strong>{{ t('重试') }}</strong>
    </span>
  </button>

  <Teleport v-if="preview" to="body">
    <dialog ref="dialog" class="canvas-preview workspace-redesign" :aria-labelledby="headingId"
      @keydown.stop @keyup.stop @click.self="dialog?.close()" @cancel.prevent="dialog?.close()" @close="resetPreview">
      <header>
        <h2 :id="headingId">{{ label }}</h2>
        <button type="button" class="preview-close" autofocus :aria-label="t('关闭图片预览')" @click="dialog?.close()">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>
      <div class="preview-viewport">
        <button type="button" class="preview-zoom" :aria-pressed="zoom" :aria-label="t('按原始尺寸查看')"
          @click="zoom = !zoom">
          <img :src="url" :alt="label" @error="onImageEvent" />
        </button>
      </div>
      <div class="preview-actions">
        <button type="button" aria-live="polite" @blur="copied = ''" @click="copy('id')">
          {{ copied === 'id' ? t('已复制') : t('复制媒体 ID') }}
        </button>
        <button v-if="!mediaId.startsWith('local_')" type="button" aria-live="polite" @blur="copied = ''" @click="copy('link')">
          {{ copied === 'link' ? t('已复制') : t('复制媒体链接') }}
        </button>
        <button type="button" class="preview-download" @click="download">
          <Download :size="16" aria-hidden="true" />{{ t('下载原图') }}
        </button>
        <label v-if="manual" role="status">
          {{ t('复制失败，请手动选择文本复制。') }}
          <input ref="manualInput" readonly :value="manual" @focus="manualInput?.select()" />
        </label>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { Download, X } from 'lucide-vue-next';
import { downloadBlob, notify } from '../../composables/ui';
import { t } from '../../lib/i18n';
import { lockBodyScroll } from '../../lib/scrollLock';
import { canvases } from '../../lib/storage';

const props = defineProps<{ mediaId: string; user: string | null; title: string }>();
const headingId = useId();
const label = computed(() => props.title.trim() || t('图片'));
const state = ref<'loading' | 'ready' | 'failed'>('loading');
const url = ref('');
const retry = ref(0);
const preview = ref(false);
const zoom = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
const manualInput = ref<HTMLInputElement | null>(null);
const manual = ref('');
const copied = ref('');
let original: Blob | undefined;
let releaseScroll: (() => void) | undefined;

function releaseImage() {
  if (url.value) URL.revokeObjectURL(url.value);
  url.value = '';
  original = undefined;
}
onMounted(() => {
  watch([() => props.mediaId, () => props.user, retry], async ([id, user], _, onCleanup) => {
    let stale = false;
    onCleanup(() => {
      stale = true;
      releaseImage();
    });
    resetPreview();
    state.value = 'loading';
    try {
      const blob = await canvases.readMedia(id, user);
      if (stale) return;
      url.value = URL.createObjectURL(blob);
      original = blob;
    } catch {
      if (!stale) state.value = 'failed';
    }
  }, { immediate: true });
});
onBeforeUnmount(resetPreview);

function onImageEvent(event: Event) {
  if ((event.currentTarget as HTMLImageElement).src !== url.value) return;
  if (event.type === 'load') state.value = 'ready';
  else {
    state.value = 'failed';
    releaseImage();
    resetPreview();
  }
}
async function activate() {
  if (state.value === 'failed') { retry.value++; return; }
  if (state.value !== 'ready' || preview.value) return;
  preview.value = true;
  await nextTick();
  if (!dialog.value) return;
  dialog.value.showModal();
  releaseScroll = lockBodyScroll();
}
function resetPreview() {
  dialog.value?.close();
  releaseScroll?.();
  releaseScroll = undefined;
  preview.value = zoom.value = false;
  copied.value = manual.value = '';
}
function download() {
  if (!original) return;
  const name = original instanceof File && original.name || label.value;
  const base = name.replace(/\.(jpe?g|png|webp|avif|bmp|gif)$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  const ext = original.type.slice(6).replace('jpeg', 'jpg');
  try { downloadBlob(original, `${base || props.mediaId}.${ext}`); }
  catch { notify(t('图片下载失败，请重试。')); }
}
async function copy(kind: 'id' | 'link') {
  const target = dialog.value;
  if (!target || (kind === 'link' && props.mediaId.startsWith('local_'))) return;
  const text = kind === 'id' ? props.mediaId : `${location.origin}/api/media/${props.mediaId}`;
  copied.value = manual.value = '';
  try {
    await navigator.clipboard.writeText(text);
    if (target.open) copied.value = kind;
  } catch {
    if (!target.open) return;
    manual.value = text;
    await nextTick();
    manualInput.value?.focus();
  }
}
</script>

<style scoped>
button.canvas-thumbnail {
  display: grid; place-items: center; position: relative; width: 100%; height: 152px; padding: 0;
  border: 0; border-radius: 10px; overflow: hidden; background: var(--bg-subtle);
  color: var(--text-secondary); font-size: 13px; cursor: zoom-in;
}
button.canvas-thumbnail:disabled { opacity: 1; cursor: wait; }
button.canvas-thumbnail:not([aria-haspopup]):enabled { cursor: pointer; }
.canvas-thumbnail img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.canvas-thumbnail strong { display: block; margin-top: 6px; color: var(--accent-blue); }
.canvas-preview {
  width: min(960px, 100vw - 24px); max-width: none; max-height: calc(100dvh - 24px); margin: auto; padding: 0;
  border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-surface);
  color: var(--text-primary); box-shadow: 0 18px 64px #25262826; overscroll-behavior: contain;
}
.canvas-preview::backdrop { background: #181c2780; }
.canvas-preview header, .preview-actions { display: flex; align-items: center; gap: 8px; }
.canvas-preview header { justify-content: space-between; padding: 6px 8px 6px 18px; }
.canvas-preview h2 { font-size: 16px; overflow-wrap: anywhere; }
.canvas-preview button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 6px 12px;
  border: 1px solid var(--border-color); border-radius: var(--radius-sm); background: var(--bg-surface);
  color: var(--text-primary); font: inherit; font-weight: 500; cursor: pointer;
}
.canvas-preview button:hover { background: var(--bg-hover); }
.canvas-preview :focus-visible { outline: 2px solid var(--accent-blue); outline-offset: 2px; }
.canvas-preview .preview-close { flex: none; width: 44px; height: 44px; border: none; }
.preview-viewport { overflow: auto; max-height: 68dvh; background: var(--bg-subtle); }
.canvas-preview .preview-zoom {
  display: block; width: 100%; padding: 0; border: none; border-radius: 0; background: transparent; cursor: zoom-in; outline-offset: -3px;
}
.preview-zoom img { display: block; margin: auto; max-width: 100%; max-height: 68dvh; object-fit: contain; }
.preview-zoom[aria-pressed=true] { width: max-content; min-width: 100%; cursor: zoom-out; }
.preview-zoom[aria-pressed=true] img { max-width: none; max-height: none; }
.preview-actions { justify-content: flex-end; flex-wrap: wrap; padding: 12px; }
.canvas-preview .preview-download { color: white; background: var(--accent-blue); border: none; }
.canvas-preview .preview-download:hover { background: #284cb6; }
.preview-actions label { width: 100%; font-size: 13px; }
.preview-actions input { width: 100%; padding: 8px; font-size: 16px; background: var(--bg-subtle); border-radius: var(--radius-sm); }
@media (max-width: 640px) {
  .preview-actions button { flex: 1 0 auto; min-height: 44px; padding-inline: 8px; }
}
</style>
