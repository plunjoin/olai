<template>
  <section class="commerce-canvas" :aria-label="t('电商画布')">
    <header class="workspace-toolbar canvas-header">
      <h1>
        <button class="canvas-project" :disabled="locked || working" :title="t('画布项目')" aria-haspopup="dialog" @click="projectMenu = true">
          <FolderOpen :size="18" /><span>{{ active.title }}</span><ChevronDown :size="16" />
        </button>
      </h1>
      <span class="canvas-save" role="status">
        <template v-if="saveState === 'unreadable' || saveState === 'failed'">
          <span :title="saveError">{{ saveState === 'unreadable' ? t('读取失败，已暂停保存。') : t('保存失败') }}</span>
          <button @click="saveState === 'failed' ? save() : load()">{{ saveState === 'failed' ? t('重试保存') : t('重新加载') }}</button>
        </template>
        <template v-else>
          <component :is="user ? Cloud : HardDrive" :size="15" />
          {{ progress || (uploading ? t('正在上传…') : saveState === 'saving' ? t('保存中…') : saveState === 'new' ? t('自动保存') : user ? t('已保存到云端') : t('已保存到本机')) }}
          <span v-if="user && localImages" class="canvas-device-only"> · {{ t('部分图片仅在本机') }}</span>
        </template>
      </span>
      <div class="canvas-actions">
        <button :aria-label="t('撤销')" :title="t('撤销')" :disabled="locked || working || !undoStack.length" @click="history(true)"><Undo2 :size="18" /></button>
        <button :aria-label="t('重做')" :title="t('重做')" :disabled="locked || working || !redoStack.length" @click="history(false)"><Redo2 :size="18" /></button>
        <button :aria-label="t('删除所选')" :title="t('删除所选')" :disabled="locked || working || !getSelectedElements.length" @click="removeSelected"><Trash2 :size="17" /></button>
        <button class="canvas-export-button" :aria-label="t('导出图片')" :title="t('导出图片')" :disabled="!exportable.length || working" @click="showExport(exportable)"><Download :size="16" /><span>{{ t('导出') }} · {{ exportable.length }}</span></button>
      </div>
    </header>
    <input ref="fileInput" hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" @change="upload" />
    <div class="canvas-stage" @dragover.prevent @drop.prevent="drop">
      <div v-if="!loaded" class="canvas-empty" role="status">{{ saveError || t('正在读取画布…') }}</div>
      <template v-else>
        <div class="canvas-palette" role="toolbar" :aria-label="t('添加节点')">
          <button v-for="tool in tools" :key="tool.type" :disabled="locked || working" :draggable="!locked && !working"
            :title="t('添加{type}', { type: labels[tool.type] })" @dragstart="drag($event, tool.type)" @click="addTool(tool.type)">
            <component :is="tool.icon" :size="19" />{{ labels[tool.type] }}
          </button>
        </div>
        <VueFlow :min-zoom="0.2" :max-zoom="2" :default-viewport="initialViewport" :delete-key-code="null"
          :connection-mode="ConnectionMode.Strict" :is-valid-connection="validConnection" :connection-radius="24" :connect-on-click="true"
          :nodes-draggable="!working && !locked" :nodes-connectable="!working && !locked" :class="{ 'canvas-locked': working || switching }"
          @connect="connect" @nodes-initialized="onMeasured">
          <Background :gap="20" :size="1" pattern-color="#d6d5cf" />
          <template #node-product="{ id, data }">
            <article class="canvas-card" :inert="working || switching">
              <CanvasPicture :data="data" :label="nodeLabel(id)" :user="user">
                <template #actions>
                  <button @click="choose(false, id)">{{ t('替换') }}</button>
                  <button :title="t('从我的库选择图片')" :aria-label="t('从我的库选择图片')" @click="choose(true, id)"><Library :size="16" /></button>
                </template>
                <div class="canvas-placeholder nodrag nopan">
                  <button class="canvas-primary" @click="choose(false, id)">{{ t('上传商品图') }}</button>
                  <button @click="choose(true, id)">{{ t('从我的库选择图片') }}</button>
                </div>
              </CanvasPicture>
              <Handle type="source" :position="Position.Right" />
            </article>
          </template>
          <template #node-prompt="{ id, data }">
            <div :inert="working || switching">
              <CanvasPrompt :label="nodeLabel(id)" :data="data" :stacked="stacked" @fork="add('prompt', data)"
                @editing="editing = $event" @preset="setPreset(id, $event)" />
            </div>
          </template>
          <template #node-generate="{ id, data }">
            <div :inert="working || switching">
              <CanvasTask :id="id" :data="data" :nodes="choices" :edges="edges" :stacked="stacked"
                @input="(port, source) => selectInput(id, port, source)" @run="run(id, $event)" />
            </div>
          </template>
          <template #node-result="{ id, data }">
            <article class="canvas-card" :inert="working || switching">
              <Handle id="generate" type="target" :position="Position.Left" />
              <CanvasPicture :data="data" :label="nodeLabel(id)" :user="user">
                <template #actions>
                  <button :aria-label="t('导出图片')" :title="t('导出图片')" @click="showExport([id])"><Download :size="16" /></button>
                  <button :aria-label="t('再生成一张')" :title="t('再生成一张')" @click="runAgain(id)"><RefreshCw :size="16" /></button>
                </template>
                <div class="canvas-placeholder" role="status">
                  <template v-if="data.status !== 'failed'">{{ data.status === 'running' ? t('生成中…') : t('等待生成') }}</template>
                  <template v-else><span class="canvas-error">{{ data.error }}</span><button class="canvas-primary nodrag nopan" @click="retry(id)">{{ t('单张重试') }}</button></template>
                </div>
              </CanvasPicture>
              <div v-if="data.mediaId && data.error" class="canvas-error nodrag nopan">{{ data.error }} <button @click="refile(data)">{{ t('重试入库') }}</button></div>
              <small v-else-if="data.mediaId">{{ t('已存入我的库') }} · {{ data.params?.aspectRatio }} · {{ data.params?.size }}</small>
              <Handle type="source" :position="Position.Right" />
            </article>
          </template>
          <template #node-export="{ id }">
            <article class="canvas-card" :inert="working || switching">
              <Handle id="result" type="target" :position="Position.Left" />
              <h2><Download :size="17" /><span>{{ t('导出图片') }}</span><GripHorizontal :size="17" /></h2>
              <div class="canvas-output-list nodrag nowheel nopan">
                <p v-if="!results.length">{{ t('生成图片后，在这里选择导出内容。') }}</p>
                <label v-for="item in results" :key="item.id" class="canvas-check">
                  <input type="checkbox" :checked="outputs(id).includes(item.id)" @change="toggleResult(item.id, id)" />
                  <span>{{ item.data.title || nodeLabel(item.id) }}</span><Star v-if="item.data.favorite" :size="14" />
                </label>
              </div>
              <div class="canvas-row nodrag nopan"><button class="canvas-primary" :disabled="!outputs(id).length" @click="showExport(outputs(id))">{{ t('导出') }} · {{ outputs(id).length }}</button></div>
            </article>
          </template>
          <Controls :show-interactive="false" :show-zoom="false" :show-fit-view="false" position="bottom-left">
            <ControlButton :aria-label="t('缩小画布')" :disabled="viewport.zoom <= 0.2" @click="zoomOut()"><Minus :size="17" /></ControlButton>
            <ControlButton class="canvas-scale" :aria-label="t('恢复原始比例')" @click="zoomTo(1)">{{ Math.round(viewport.zoom * 100) }}%</ControlButton>
            <ControlButton :aria-label="t('放大画布')" :disabled="viewport.zoom >= 2" @click="zoomIn()"><Plus :size="17" /></ControlButton>
            <ControlButton :aria-label="t('适应画布')" :title="t('适应画布')" :disabled="!nodes.length" @click="fit"><Scan :size="18" /></ControlButton>
          </Controls>
          <MiniMap pannable zoomable :width="144" :height="92" :node-border-radius="8" node-color="#90a5c7" mask-color="rgba(65,71,84,.08)" :aria-label="t('画布小地图')" />
        </VueFlow>
        <div v-if="!nodes.length" class="canvas-empty">
          <div class="canvas-start">
            <div class="canvas-art" aria-hidden="true"><ImageIcon :size="32" /><Sparkles :size="19" /></div>
            <h2>{{ t('从一张商品图开始') }}</h2>
            <p>{{ t('拖入商品图，搭配提示词和场景生成一组图片。') }}</p>
            <button class="canvas-primary" :disabled="working" @click="choose(false)"><Upload :size="17" />{{ uploading ? t('正在上传…') : t('上传商品图') }}</button>
            <button :disabled="working" @click="choose(true)"><Library :size="17" />{{ t('从我的库选择图片') }}</button>
          </div>
        </div>
      </template>
    </div>
    <footer>{{ t('拖动节点调整位置，拖动圆点连线。按住 Shift 框选，按 Delete 删除。') }}</footer>
    <CanvasProjects v-if="projectMenu" :active="active" :projects="projects" @close="projectMenu = false" @action="projectAction" />
    <CanvasLibrary v-if="library" @pick="picked" @close="library = false" />
    <CanvasExport v-if="exportItems" :items="exportItems" :user="user" :title="active.title" @close="exportItems = undefined" />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { ConnectionMode, Handle, Position, VueFlow } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { ControlButton, Controls } from '@vue-flow/controls';
import { MiniMap } from '@vue-flow/minimap';
import { ChevronDown, Cloud, Download, FolderOpen, GripHorizontal, HardDrive, Image as ImageIcon, Images, Library, Minus, Plus, Redo2, RefreshCw, Scan, Sparkles, Star, TextCursorInput, Trash2, Undo2, Upload } from 'lucide-vue-next';
import { t } from '../lib/i18n';
import { useCanvasProjects } from '../lib/canvasStore';
import { labels, useCanvasEditor } from '../lib/canvasEditor';
import { useCanvasProducts } from '../lib/canvasProducts';
import { useCanvasRun } from '../lib/canvasRun';
import type { CanvasKind, ImageParams } from '../lib/canvas';
import { confirmAction, promptAction } from '../composables/dialog';
import { notify } from '../composables/ui';
import CanvasProjects from './canvas/CanvasProjects.vue';
import CanvasLibrary from './canvas/CanvasLibrary.vue';
import CanvasPicture from './canvas/CanvasPicture.vue';
import CanvasPrompt from './canvas/CanvasPrompt.vue';
import CanvasTask from './canvas/CanvasTask.vue';
import CanvasExport from './canvas/CanvasExport.vue';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/minimap/dist/style.css';
import '../styles/canvas.css';

const props = defineProps<{ userId?: string }>();
const user = props.userId ?? null;
const store = useCanvasProjects(user);
const { flow, active, projects, stacked, initialViewport, onMeasured, loaded, saveState, saveError, save, load, fit, editing, undoStack, redoStack, history, switching } = store;
const { nodes, edges, findNode, getSelectedElements, getSelectedNodes, viewport, zoomIn, zoomOut, zoomTo } = flow;
const editor = useCanvasEditor(store);
const { locked, add, validConnection, connect, removeSelected, selectInput } = editor;
const { fileInput, library, uploading, choose, picked, upload, product } = useCanvasProducts(store, editor, user);
const { run, retry, refile, busy, progress } = useCanvasRun(store, user);
const working = computed(() => busy.value || uploading.value);
const localImages = computed(() => nodes.value.some(({ data }) => data.mediaId?.startsWith('local_') || data.referenceId?.startsWith('local_')));
const projectMenu = ref(false);
const tools = [{ type: 'product', icon: ImageIcon }, { type: 'prompt', icon: TextCursorInput }, { type: 'generate', icon: Images }, { type: 'export', icon: Download }] as const;
const choices = computed(() => {
  const counters: Record<string, number> = {};
  return nodes.value.map(({ id, type, data }) => {
    const kind = type as CanvasKind;
    const index = counters[kind] = (counters[kind] ?? 0) + 1;
    return { id, type, label: data.title || `${labels[kind]} ${index}` };
  });
});
function nodeLabel(id: string) { return choices.value.find(n => n.id === id)?.label ?? ''; }
async function projectAction(action: 'new' | 'copy' | 'delete' | 'switch' | 'rename', id?: string) {
  projectMenu.value = false;
  await nextTick();
  if (action === 'switch') { if (active.value.id !== id) await store.change(action, id); return; }
  if (action === 'delete') {
    if (await confirmAction(t('删除画布？'), t('将删除「{title}」及其连线，不会删除我的库中的作品。此操作不可撤销。', { title: active.value.title }))) await store.change('delete');
    return;
  }
  const initial = action === 'new' ? '' : action === 'copy' ? t('{title} 副本', { title: active.value.title.slice(0, 90) }) : active.value.title;
  const name = await promptAction(t({ new: '新建画布', copy: '复制画布', rename: '重命名画布' }[action]), t('为画布填写一个易于辨认的名称。'), initial, t('画布名称'));
  if (!name) return;
  if (action === 'rename') store.rename(name);
  else await store.change(action, name);
}
function drag(event: DragEvent, type: CanvasKind) { event.dataTransfer?.setData('application/x-olai-node', type); }
function drop(event: DragEvent) {
  if (!event.dataTransfer || working.value || locked.value) return;
  const position = flow.screenToFlowCoordinate({ x: event.clientX - 155 * viewport.value.zoom, y: event.clientY - 24 * viewport.value.zoom });
  const file = event.dataTransfer.files[0];
  if (file) { void product(file, undefined, nodes.value.length ? position : undefined); return; }
  const tool = tools.find(item => item.type === event.dataTransfer!.getData('application/x-olai-node'));
  if (tool) add(tool.type, undefined, position);
}
function addTool(type: CanvasKind) {
  const selected = getSelectedNodes.value.filter(n => n.type === 'result' && n.data.mediaId);
  const target = add(type);
  if (target && type === 'export') for (const item of selected) connect({ source: item.id, target, targetHandle: 'result' });
}
function setPreset(source: string, params: ImageParams) {
  for (const edge of edges.value) if (edge.source === source) {
    const target = findNode(edge.target);
    if (target?.type === 'generate') target.data.params = { ...params };
  }
}
const results = computed(() => nodes.value.filter(n => n.type === 'result' && n.data.mediaId && !n.data.hidden));
const exportable = computed(() => {
  const selected = results.value.filter(n => n.selected);
  return (selected.length ? selected : results.value).map(n => n.id);
});
const exportItems = ref<{ id: string; mediaId: string; title: string }[]>();
function outputs(id: string) { return results.value.filter(item => edges.value.some(e => e.source === item.id && e.target === id)).map(n => n.id); }
function toggleResult(source: string, target: string) {
  const edge = edges.value.find(e => e.source === source && e.target === target);
  if (edge) flow.removeEdges(edge.id);
  else connect({ source, target, targetHandle: 'result' });
}
function showExport(ids: string[]) {
  exportItems.value = ids.map(id => ({ id, mediaId: findNode(id)!.data.mediaId, title: nodeLabel(id) }));
}
function runAgain(id: string) {
  const source = edges.value.find(e => e.target === id)?.source;
  if (!source) { notify(t('请先连接生成任务。')); return; }
  void run(source, [], id, true);
}
function keyboard(event: KeyboardEvent) { if (!working.value) editor.shortcut(event); }
function leaving(event: BeforeUnloadEvent) {
  if (working.value || saveState.value === 'failed') { event.preventDefault(); event.returnValue = true; }
}
onBeforeRouteLeave(async () => {
  if (working.value || switching.value) { notify(t('正在处理，请完成后再离开画布。')); return false; }
  if (saveState.value === 'saving' || saveState.value === 'failed') return save();
});
onMounted(() => { window.addEventListener('keydown', keyboard); window.addEventListener('beforeunload', leaving); });
onBeforeUnmount(() => { window.removeEventListener('keydown', keyboard); window.removeEventListener('beforeunload', leaving); });
</script>
