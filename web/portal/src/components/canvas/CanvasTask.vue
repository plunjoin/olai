<template>
  <article class="canvas-card canvas-task">
    <h2><Images :size="17" /><span>{{ t('生成任务') }}</span><GripHorizontal :size="17" /></h2>
    <label v-for="port in ports" :key="port" class="canvas-port">
      <Handle :id="port" type="target" :position="stacked && port === 'product' ? Position.Right : Position.Left" />
      {{ labels[port] }}
      <select class="nodrag nopan nowheel" :aria-label="t('连接{input}', { input: labels[port] })"
        :value="edges.find(e => e.target === id && e.targetHandle === port)?.source || ''"
        @change="emit('input', port, ($event.target as HTMLSelectElement).value)">
        <option value="">{{ t('未连接') }}</option>
        <option v-for="node in nodes.filter(n => n.type === port)" :key="node.id" :value="node.id">{{ node.label }}</option>
      </select>
    </label>
    <div v-for="group in options" :key="group.field" class="canvas-parameter nodrag nopan" role="group" :aria-label="group.label">
      <span>{{ group.label }}</span>
      <button v-for="option in group.values" :key="option" :aria-pressed="params[group.field] === option" @click="Object.assign(params, { [group.field]: option })">{{ option }}</button>
    </div>
    <div class="canvas-row nodrag nopan">
      <button class="canvas-primary" @click="emit('run', data.sceneIds ?? [])"><Play :size="15" />{{ data.taskId ? t('整组重跑') : t('生成图片') }}</button>
      <button @click="selected = [...(data.sceneIds ?? [])]; batch = true">{{ t('多场景') }}{{ data.sceneIds?.length ? ` · ${data.sceneIds.length}` : '' }}</button>
    </div>
    <p role="status" :class="{ 'canvas-error': data.status === 'failed' }">{{ data.error || (data.status === 'running' ? t('生成中…') : data.status === 'success' ? t('生成完成') : t('AI 生成参考图，需人工筛选。')) }}</p>
    <Handle type="source" :position="Position.Right" />
  </article>
  <Teleport v-if="batch" to="body">
    <div class="workspace-redesign commerce-brief-host">
      <dialog ref="dialog" class="canvas-dialog" :aria-label="t('多场景')" @close="batch = false" @keydown.stop>
        <header><h2>{{ t('选择场景') }}</h2><button :aria-label="t('关闭')" @click="dialog?.close()"><X :size="18" /></button></header>
        <p>{{ t('每个场景按推荐比例生成 {n} 张，沿用当前尺寸。', { n: params.count }) }}</p>
        <label v-for="(scene, index) in scenes" :key="scene.title" class="canvas-check">
          <input v-model="selected" type="checkbox" :value="index" />{{ t(scene.title) }} <small>{{ scene.params.aspectRatio }}</small>
        </label>
        <button class="canvas-primary" @click="batch = false; emit('run', [...selected])">{{ selected.length ? t('生成 {n} 张', { n: params.count * selected.length }) : t('仅用当前提示词生成') }}</button>
      </dialog>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { GripHorizontal, Images, Play, X } from 'lucide-vue-next';
import { t } from '../../lib/i18n';
import { ratios, sizes, type CanvasData } from '../../lib/canvas';
import { labels } from '../../lib/canvasEditor';
import { scenes } from '../../lib/marketingCopy';
const props = defineProps<{ id: string; data: CanvasData; stacked: boolean; nodes: { id: string; type?: string; label: string }[]; edges: { source: string; target: string; targetHandle?: string | null }[] }>();
const emit = defineEmits<{ input: [port: 'product' | 'prompt', source: string]; run: [selected: number[]] }>();
const params = computed(() => props.data.params!);
const ports = ['product', 'prompt'] as const;
const options = [
  { label: t('每组张数'), field: 'count', values: [1, 2, 3, 4] },
  { label: t('图片比例'), field: 'aspectRatio', values: ratios },
  { label: t('图片尺寸'), field: 'size', values: sizes },
] as const;
const selected = ref<number[]>([]);
const batch = ref(false);
const dialog = ref<HTMLDialogElement>();
watch(dialog, value => value?.showModal());
</script>
