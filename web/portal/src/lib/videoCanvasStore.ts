import { nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue';
import { useVueFlow, type Node } from '@vue-flow/core';
import {
  createStarterFilmProject, duplicateFilmProject, isFilmCanvas, settleFilmProject,
  snapshotFilmGraph, toFlowEdges, toFlowNodes,
  type FilmCanvasProject, type FilmGraph, type FilmNode,
} from './filmCanvas';
import type { VideoWorkflowProject } from './videoWorkflow';
import { getAll, put, remove } from './storage';
import { t } from './i18n';
import { afterSuccessfulCanvasWrite } from './canvasSaveResult';
import { notify } from '../composables/ui';

type StoredWorkflow = FilmCanvasProject | VideoWorkflowProject;

export function useVideoCanvasStore(user: string | null) {
  const flow = useVueFlow();
  const { nodes, edges, dimensions, setNodes, setEdges, addEdges, removeEdges } = flow;
  const loaded = ref(false);
  const switching = ref(false);
  const saveState = ref<'new' | 'saving' | 'saved' | 'failed' | 'unreadable'>('new');
  const saveError = ref('');
  const projects = shallowRef<FilmCanvasProject[]>([]);
  const legacyProjects = shallowRef<VideoWorkflowProject[]>([]);
  const activeLegacy = shallowRef<VideoWorkflowProject | null>(null);
  const activeKey = `olai.videoCanvas.active.${user ? `user:${user}` : 'guest'}`;
  const undoStack = shallowReactive<FilmGraph[]>([]);
  const redoStack = shallowReactive<FilmGraph[]>([]);
  const editing = ref(false);
  const runningCount = ref(0);
  const compact = window.matchMedia('(max-width: 640px)');

  function blank(title = t('未命名画布')): FilmCanvasProject {
    return createStarterFilmProject(title);
  }

  const active = shallowRef<FilmCanvasProject>(blank());
  let current: FilmGraph = { nodes: [], edges: [] };
  // 撤销记录来自 snapshotFilmGraph，它只保留媒体地址。本地媒体没有上传成功（没有 /api/media 地址）时，
  // 撤销或重做会把还在浏览器内存里的视频、关键帧和成片丢掉。这里按快照对象记住当时各节点的内存媒体，恢复时再放回去。
  type NodeMedia = Pick<FilmNode, 'mediaBlob' | 'keyframeBlob' | 'attachments'>;
  const snapshotMedia = new WeakMap<FilmGraph, Map<string, NodeMedia>>();
  function liveMedia(): Map<string, NodeMedia> {
    const media = new Map<string, NodeMedia>();
    for (const item of nodes.value) {
      const data = item.data as FilmNode;
      if (!data) continue;
      const entry: NodeMedia = {};
      if (data.mediaBlob instanceof Blob) entry.mediaBlob = data.mediaBlob;
      if (data.keyframeBlob instanceof Blob) entry.keyframeBlob = data.keyframeBlob;
      if (data.attachments?.some(att => att.mediaBlob instanceof Blob)) entry.attachments = data.attachments.map(att => ({ ...att }));
      if (Object.keys(entry).length) media.set(item.id, entry);
    }
    return media;
  }
  function rememberMedia(graph: FilmGraph, media = liveMedia()) { snapshotMedia.set(graph, media); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let disposed = false;
  let typing = false;
  let measured = false;

  const graph = () => snapshotFilmGraph(nodes.value as Node<FilmNode>[], edges.value);
  const isCurrent = (id: string) => !disposed && active.value.id === id;

  function apply(value: FilmGraph) {
    current = snapshotFilmGraph(toFlowNodes(value.nodes), toFlowEdges(value.edges));
    // current 本身保持不含 Blob，和 graph() 的比较方式不变；只把内存媒体放回画布节点。
    const media = snapshotMedia.get(value);
    rememberMedia(current, media ?? new Map());
    const restored = media?.size
      ? current.nodes.map(node => {
        const entry = media.get(node.id);
        return entry ? { ...node, ...entry } : node;
      })
      : current.nodes;
    setNodes(toFlowNodes(restored));
    const next = toFlowEdges(current.edges);
    // Replacing the whole list drops any edge already on screen. Clear first when the canvas is up.
    if (!edges.value.length) {
      setEdges(next);
      return;
    }
    removeEdges(edges.value.map(edge => edge.id));
    if (next.length) addEdges(next);
  }

  function fit() {
    if (!nodes.value.length) return flow.setViewport({ x: 0, y: 0, zoom: 1 });
    const topBar = compact.matches || window.innerWidth <= 768;
    return flow.fitView({
      padding: { left: topBar ? '28px' : '112px', right: '28px', top: topBar ? '88px' : '40px', bottom: '80px' },
      maxZoom: 1,
    });
  }

  function focus(id: string) {
    const node = flow.findNode(id);
    if (!node) return;
    const { width, height } = dimensions.value;
    const zoom = Math.max(0.25, Math.min(1, (width - (compact.matches ? 36 : 140)) / 340, (height - 150) / (node.dimensions.height || 440)));
    void flow.setCenter(node.position.x + 160, node.position.y + (node.dimensions.height || 360) / 2, { zoom });
  }

  function onMeasured() {
    if (measured || !nodes.value.length) return;
    measured = true;
    void fit();
  }

  function remember() {
    // 推入撤销栈前先按当前画面记住内存媒体，避免只改了 Blob、可序列化图没变时 WeakMap 仍是旧的。
    rememberMedia(current, liveMedia());
    undoStack.push(current);
    if (undoStack.length > 50) undoStack.shift();
    redoStack.length = 0;
  }

  function history(back: boolean) {
    if (switching.value || runningCount.value > 0) return;
    const value = (back ? undoStack : redoStack).pop();
    if (!value) return;
    // 当前画面进另一侧栈前也刷新一次内存媒体，撤销/重做来回都不会丢 Blob。
    rememberMedia(current, liveMedia());
    (back ? redoStack : undoStack).push(current);
    apply(value);
    schedule();
  }

  watch(editing, () => { typing = false; });

  // recordHistory=false 用于自动合并成片：合并是后台自动发生的，不是用户的一步操作。
  // 若记入撤销栈，删掉一段后第一次撤销只会退回「已删除、成片还没合好」的状态，被去掉的片段要再撤一次才回来。
  function beginRun(recordHistory = true) {
    if (recordHistory && runningCount.value === 0) remember();
    runningCount.value++;
  }

  function endRun() {
    runningCount.value = Math.max(0, runningCount.value - 1);
    if (runningCount.value === 0) {
      current = graph();
      rememberMedia(current);
      schedule();
    }
  }

  watch(() => !loaded.value || activeLegacy.value || nodes.value.some(n => n.dragging) ? null : graph(), value => {
    if (!value || JSON.stringify(value) === JSON.stringify(current)) return;
    if (runningCount.value === 0 && !typing) remember();
    current = value;
    rememberMedia(current);
    typing = editing.value;
    schedule();
  });

  function snapshot(): FilmCanvasProject {
    const g = graph();
    return {
      ...active.value,
      nodes: g.nodes,
      edges: g.edges,
      updatedAt: Math.max(Date.now(), active.value.createdAt),
    };
  }

  function schedule() {
    if (!loaded.value || disposed || saveState.value === 'unreadable' || activeLegacy.value) return;
    revision++;
    clearTimeout(timer);
    saveState.value = 'saving';
    timer = setTimeout(() => { void save(); }, 800);
  }

  async function save(): Promise<boolean> {
    if (!loaded.value || saveState.value === 'unreadable' || activeLegacy.value) return false;
    clearTimeout(timer);
    timer = undefined;
    const writing = ++revision;
    const project = snapshot();
    saveState.value = 'saving';
    try {
      await put('workflows', project, user);
      const result = afterSuccessfulCanvasWrite({ isCurrent: isCurrent(project.id), writing, revision });
      if (!result.ok) return false;
      if (result.applyLocal) {
        projects.value = [project, ...projects.value.filter(p => p.id !== project.id)];
        saveState.value = 'saved';
      }
      return true;
    } catch (error) {
      if (isCurrent(project.id) && writing === revision) {
        saveError.value = error instanceof Error ? error.message : t('保存失败');
        saveState.value = 'failed';
      }
      return false;
    }
  }

  function flush() {
    if (timer) void save();
  }

  function open(project: FilmCanvasProject, persisted: boolean) {
    clearTimeout(timer);
    timer = undefined;
    revision++;
    const mounted = loaded.value;
    const settled = settleFilmProject({ ...project, workshop: project.workshop ?? { idea: '', script: '', styleBible: { appearance: '', wardrobe: '', artStyle: '', palette: '' }, elements: [], useContinuousShot: false, usePreviousFrame: true, includeSubtitles: true } });
    activeLegacy.value = null;
    active.value = settled;
    measured = false;
    apply({ nodes: settled.nodes, edges: settled.edges });
    undoStack.length = redoStack.length = 0;
    typing = false;
    saveState.value = persisted ? 'saved' : 'new';
    loaded.value = true;
    try { localStorage.setItem(activeKey, settled.id); } catch { /* optional */ }
    if (mounted) {
      void nextTick(() => {
        if (!isCurrent(settled.id)) return;
        flow.updateNodeInternals();
        if (nodes.value.every(n => n.dimensions.width)) onMeasured();
      });
    }
  }

  function openLegacy(project: VideoWorkflowProject) {
    clearTimeout(timer);
    timer = undefined;
    activeLegacy.value = project;
  }

  function closeLegacy() {
    activeLegacy.value = null;
    void nextTick(() => {
      flow.updateNodeInternals();
      void fit();
    });
  }

  async function change(action: 'new' | 'copy' | 'delete' | 'switch', arg?: string) {
    if (switching.value || runningCount.value > 0 || !loaded.value) return;
    switching.value = true;
    try {
      await nextTick();
      if (action === 'delete') {
        const id = active.value.id;
        clearTimeout(timer);
        timer = undefined;
        revision++;
        await remove('workflows', id);
        if (disposed) return;
        projects.value = projects.value.filter(p => p.id !== id);
        open(projects.value[0] ?? blank(), !!projects.value.length);
        return;
      }
      if ((saveState.value === 'saving' || saveState.value === 'failed') && !await save()) return;
      if (disposed) return;
      if (action === 'switch') {
        const target = projects.value.find(p => p.id === arg);
        if (target) open(target, true);
        return;
      }
      const project = action === 'copy'
        ? duplicateFilmProject(snapshot(), arg || t('{title} 副本', { title: active.value.title.slice(0, 90) }))
        : blank(arg);
      open(project, false);
      await save();
    } catch (error) {
      if (action === 'delete' && saveState.value === 'saving') schedule();
      notify(error instanceof Error ? error.message : t('请重试。'));
    } finally {
      switching.value = false;
    }
  }

  function rename(title: string) {
    active.value = { ...active.value, title };
    schedule();
  }

  function patchWorkshop(workshop: FilmCanvasProject['workshop']) {
    active.value = { ...active.value, workshop };
    schedule();
  }

  async function load() {
    if (switching.value || loaded.value) return;
    switching.value = true;
    try {
      const records = await getAll<StoredWorkflow>('workflows');
      if (disposed) return;
      const list = (records || []).filter(Boolean);
      const canvasList = list.filter(isFilmCanvas).sort((a, b) => b.updatedAt - a.updatedAt);
      const legacyList = list.filter((item): item is VideoWorkflowProject => !isFilmCanvas(item)).sort((a, b) => b.updatedAt - a.updatedAt);
      projects.value = canvasList;
      legacyProjects.value = legacyList;
      let last: string | null = null;
      try { last = localStorage.getItem(activeKey); } catch { /* optional */ }
      open(canvasList.find(p => p.id === last) ?? canvasList[0] ?? blank(), !!canvasList.length);
    } catch (error) {
      saveState.value = 'unreadable';
      saveError.value = error instanceof Error ? error.message : t('无法读取画布，原始记录已保留。');
    } finally {
      switching.value = false;
    }
  }

  function replaceGraph(nextGraph: FilmGraph) {
    remember();
    apply(nextGraph);
    schedule();
    void nextTick(() => {
      flow.updateNodeInternals();
      void fit();
    });
  }

  onMounted(() => {
    window.addEventListener('pagehide', flush);
    void load();
  });

  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', flush);
    flush();
    disposed = true;
  });

  return {
    flow, loaded, switching, saveState, saveError, projects, legacyProjects, activeLegacy,
    active, undoStack, redoStack, editing, runningCount, isCurrent,
    save, load, fit, focus, onMeasured, history, beginRun, endRun, graph,
    change, rename, patchWorkshop, openLegacy, closeLegacy, replaceGraph,
  };
}
