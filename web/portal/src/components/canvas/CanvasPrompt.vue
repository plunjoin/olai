<template>
  <article class="canvas-card">
    <h2><TextCursorInput :size="17" /><span>{{ label }}</span><GripHorizontal :size="17" /></h2>
    <textarea class="nodrag nowheel nopan" :aria-label="label" :value="data.prompt" rows="5" :placeholder="t('描述商品、场景和光线…')"
      @input="input" @focus="emit('editing', true)" @blur="emit('editing', false)" />
    <div class="canvas-row nodrag nopan">
      <button class="canvas-accent" @click="brief = true"><Sparkles :size="15" />{{ data.copies ? t('查看 3 套文案') : t('简报与场景') }}</button>
      <button :aria-label="t('复制提示词')" :title="t('复制提示词')" :disabled="!data.prompt" @click="copy"><Copy :size="16" /></button>
      <button :aria-label="t('分叉提示词')" :title="t('分叉提示词')" @click="emit('fork')"><GitFork :size="16" /></button>
    </div>
    <Handle type="source" :position="stacked ? Position.Left : Position.Right" />
  </article>
  <Teleport v-if="brief" to="body">
    <div class="workspace-redesign commerce-brief-host" @focusin="emit('editing', true)" @focusout="emit('editing', false)">
      <CanvasBrief :data="data" @close="brief = false; emit('editing', false)" @preset="emit('preset', $event)" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { Copy, GitFork, GripHorizontal, Sparkles, TextCursorInput } from 'lucide-vue-next';
import { notify } from '../../composables/ui';
import { t } from '../../lib/i18n';
import { promptLimit } from '../../lib/marketingCopy';
import type { CanvasData, ImageParams } from '../../lib/canvas';
import CanvasBrief from './CanvasBrief.vue';
const props = defineProps<{ data: CanvasData; label: string; stacked: boolean }>();
const emit = defineEmits<{ editing: [value: boolean]; fork: []; preset: [params: ImageParams] }>();
const brief = ref(false);
function input(event: Event) {
  const field = event.target as HTMLTextAreaElement;
  if ([...field.value].length > promptLimit) {
    field.value = props.data.prompt ?? '';
    notify(t('提示词不能超过 4000 字，已保留原内容。请缩短后重试。'));
  } else props.data.prompt = field.value;
}
async function copy() {
  try { await navigator.clipboard.writeText(props.data.prompt || ''); notify(t('已复制')); }
  catch { notify(t('复制失败，请手动选择文本复制。')); }
}
</script>
