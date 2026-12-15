import { computed, nextTick } from 'vue';
import type { Connection, XYPosition } from '@vue-flow/core';
import { MAX_NODES, canConnect, newNode, vacantPosition, type CanvasKind, type CanvasData } from './canvas';
import type { useCanvasProjects } from './canvasStore';
import { getLocale, t } from './i18n';
import { notify, uid } from '../composables/ui';
import { dialogRequest } from '../composables/dialog';

export type CanvasStore = ReturnType<typeof useCanvasProjects>;
export const labels = { product: t('商品图'), prompt: t('提示词'), generate: t('生成任务'), result: t('生成结果'), export: t('导出') };
export function useCanvasEditor(store: CanvasStore) {
  const { nodes, edges, addNodes, removeNodes, addEdges, removeEdges, getSelectedEdges, getSelectedNodes } = store.flow;
  const locked = computed(() => !store.loaded.value || store.switching.value || store.running.value);
  function validConnection(c: Connection) {
    // Vue Flow also validates existing edges on restore. Exclude only the edge itself.
    const existing = 'id' in c ? edges.value.filter(e => e.id !== c.id) : edges.value;
    return canConnect(c, nodes.value, existing);
  }
  function connect(c: Connection) {
    if (locked.value || !canConnect(c, nodes.value, edges.value)) return;
    addEdges({ id: uid(), source: c.source, target: c.target, targetHandle: c.targetHandle });
  }
  function selectInput(target: string, type: 'product' | 'prompt', source: string) {
    if (locked.value) return;
    const edge = edges.value.find(e => e.target === target && e.targetHandle === type);
    if (edge?.source === source) return;
    if (edge) removeEdges(edge.id);
    if (source) connect({ source, target, targetHandle: type });
  }
  function add(type: CanvasKind, data?: CanvasData, position?: XYPosition) {
    if (locked.value) return;
    if (nodes.value.length >= MAX_NODES) { notify(t('单个画布最多 200 个节点。')); return; }
    const node = newNode(uid(), type, position ?? vacantPosition(nodes.value, type, store.stacked.value), getLocale());
    if (data) Object.assign(node.data, JSON.parse(JSON.stringify(data)));
    addNodes(node);
    if (type === 'generate') {
      for (const port of ['product', 'prompt'] as const) {
        const inputs = nodes.value.filter(n => n.type === port);
        if (inputs.length === 1) connect({ source: inputs[0].id, target: node.id, targetHandle: port });
      }
    }
    if (!position) {
      // fitView ignores nodes until ResizeObserver has supplied dimensions.
      const project = store.active.value.id;
      let frames = 0;
      const reveal = () => {
        const added = store.flow.findNode(node.id);
        if (!added || !store.isCurrent(project) || ++frames > 60) return;
        if (!added.dimensions.width) { requestAnimationFrame(reveal); return; }
        if (store.stacked.value || nodes.value.length > 4) store.focus(node.id);
        else void store.fit();
      };
      void nextTick(() => requestAnimationFrame(reveal));
    }
    return node.id;
  }
  function removeSelected() {
    if (locked.value) return;
    removeEdges(getSelectedEdges.value);
    removeNodes(getSelectedNodes.value);
  }
  function shortcut(event: KeyboardEvent) {
    if (locked.value || event.altKey || dialogRequest.value || document.querySelector('dialog[open]') ||
      (event.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); removeSelected(); return;
    }
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || (key !== 'z' && key !== 'y')) return;
    event.preventDefault();
    store.history(key === 'z' && !event.shiftKey);
  }
  return { locked, add, connect, validConnection, selectInput, removeSelected, shortcut };
}
