import { nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue';
import { useVueFlow, type ViewportTransform } from '@vue-flow/core';
import { inLayout, layoutOf, snapshotGraph, type CanvasGraph, type CanvasLayout, type CanvasProject, type CanvasView } from './canvas';
import { canvases } from './storage';
import { t } from './i18n';
import { afterSuccessfulCanvasWrite } from './canvasSaveResult';
import { notify, uid } from '../composables/ui';

export function useCanvasProjects(user: string | null) {
  const flow = useVueFlow();
  const { nodes, edges, viewport, dimensions, setNodes, setEdges } = flow;
  const compact = window.matchMedia('(max-width: 640px)');
  const stacked = ref(compact.matches);
  const loaded = ref(false);
  const switching = ref(false);
  const saveState = ref<'new' | 'saving' | 'saved' | 'failed' | 'unreadable'>('new');
  const saveError = ref('');
  const initialViewport = shallowRef<ViewportTransform>();
  const projects = shallowRef<CanvasProject[]>([]);
  const activeKey = `olai.canvas.active.${user ? `user:${user}` : 'guest'}`;
  const undoStack = shallowReactive<CanvasGraph[]>([]);
  const redoStack = shallowReactive<CanvasGraph[]>([]);
  const editing = ref(false);
  const running = ref(false);
  const origin = { x: 0, y: 0, zoom: 1 };
  function blank(title = t('未命名画布')): CanvasProject {
    const now = Date.now();
    return { id: uid(), title, version: 1, createdAt: now, updatedAt: now, stacked: stacked.value, viewport: { ...origin }, nodes: [], edges: [] };
  }
  const active = shallowRef(blank());
  let current: CanvasGraph = { nodes: [], edges: [] };
  let alternate: CanvasLayout | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let disposed = false;
  let typing = false;
  let measured = false;
  let initialWidth: number | undefined;
  let pendingImport = false;
  const graph = () => snapshotGraph(nodes.value, edges.value);
  const isCurrent = (id: string) => !disposed && active.value.id === id;

  function apply(value: CanvasGraph) {
    current = snapshotGraph(value.nodes, value.edges);
    setNodes(value.nodes);
    setEdges(value.edges);
  }
  function fit() {
    if (!nodes.value.length) return flow.setViewport(origin);
    const topBar = compact.matches || window.innerWidth <= 768;
    return flow.fitView({ padding: { left: topBar ? '28px' : '112px', right: '28px', top: topBar ? '88px' : '40px', bottom: '80px' }, maxZoom: 1.05 });
  }
  // Focus the new node rather than shrinking a long project to an unreadable overview.
  function focus(id: string) {
    const node = flow.findNode(id);
    if (!node) return;
    const { width, height } = dimensions.value;
    const zoom = Math.max(.2, Math.min(1, (width - (stacked.value ? 36 : 128)) / 310, (height - 150) / (node.dimensions.height || 400)));
    if (stacked.value && node.id === nodes.value[0].id && nodes.value.length > 1) {
      void flow.setViewport({ x: (width - 310 * zoom) / 2 - node.position.x * zoom, y: 88 - node.position.y * zoom, zoom });
    } else void flow.setCenter(node.position.x + 155, node.position.y + (node.dimensions.height || 300) / 2, { zoom });
  }
  function onMeasured() {
    if (measured || !nodes.value.length) return;
    measured = true;
    if (!initialViewport.value || (initialWidth && initialWidth !== dimensions.value.width)) {
      if (stacked.value) focus(nodes.value[0].id);
      else void fit();
    }
  }
  function switchLayout(value: CanvasGraph, view: CanvasView, resizing = false) {
    const next = alternate;
    alternate = layoutOf(value.nodes, view);
    const layout = inLayout(value, stacked.value, next);
    // A resize must not orphan in-flight result writes or an open brief.
    if (resizing) {
      for (const node of layout.nodes) flow.findNode(node.id)!.position = node.position;
      current = graph();
    } else apply(layout);
    return next;
  }
  watch(() => dimensions.value.width, async (width, previous) => {
    if (!loaded.value || !width) return;
    if (stacked.value === compact.matches) {
      if (previous && measured && nodes.value.length) void fit();
      return;
    }
    stacked.value = compact.matches;
    const view = switchLayout(graph(), { viewport: viewport.value, canvasWidth: previous || undefined }, true);
    undoStack.length = redoStack.length = 0;
    await nextTick();
    if (disposed || width !== dimensions.value.width) return;
    flow.updateNodeInternals();
    if (view && (!view.canvasWidth || view.canvasWidth === width)) void flow.setViewport(view.viewport);
    else if (stacked.value && nodes.value.length) focus(nodes.value[0].id);
    else void fit();
    if (nodes.value.length) schedule();
  });

  function remember() {
    undoStack.push(current);
    if (undoStack.length > 50) undoStack.shift();
    redoStack.length = 0;
  }
  function history(back: boolean) {
    if (switching.value || running.value) return;
    const value = (back ? undoStack : redoStack).pop();
    if (!value) return;
    (back ? redoStack : undoStack).push(current);
    apply(value);
    schedule();
  }
  watch(editing, () => { typing = false; });
  // Treat one run as one history step. Never put intermediate billable job
  // states in the undo stack: undo/redo must not restart a request.
  function beginRun() { remember(); running.value = true; }
  function endRun() { current = graph(); running.value = false; schedule(); }
  watch(() => !loaded.value || nodes.value.some(n => n.dragging) ? null : graph(), value => {
    if (!value || JSON.stringify(value) === JSON.stringify(current)) return;
    if (!running.value && !typing) remember();
    current = value;
    typing = editing.value;
    schedule();
  });
  watch(() => [viewport.value.x, viewport.value.y, viewport.value.zoom], () => {
    if (loaded.value && !switching.value && measured && nodes.value.length) schedule();
  });

  function snapshot(): CanvasProject {
    return { ...active.value, ...graph(), updatedAt: Math.max(Date.now(), active.value.createdAt),
      stacked: stacked.value, alternate, canvasWidth: dimensions.value.width || undefined, viewport: { ...viewport.value } };
  }
  function schedule() {
    if (!loaded.value || disposed || saveState.value === 'unreadable') return;
    revision++;
    clearTimeout(timer);
    saveState.value = 'saving';
    timer = setTimeout(save, 800);
  }
  async function save() {
    if (!loaded.value || saveState.value === 'unreadable') return false;
    clearTimeout(timer);
    timer = undefined;
    const writing = ++revision;
    const project = snapshot();
    saveState.value = 'saving';
    try {
      await canvases.save(project, user);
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
  function flush() { if (timer) void save(); }
  function open(project: CanvasProject, persisted: boolean) {
    clearTimeout(timer);
    timer = undefined;
    revision++;
    const mounted = loaded.value;
    active.value = project;
    stacked.value = compact.matches;
    alternate = project.alternate;
    const value = snapshotGraph(project.nodes, project.edges);
    // The MVP queue lives in this page only. Reload never silently rebills.
    for (const { data } of value.nodes) {
      if (data.status === 'running' || data.status === 'queued') {
        data.status = 'failed';
        data.error = t('上次请求被中断，请点击重试。');
      }
    }
    measured = false;
    let view: CanvasView | undefined = project;
    if (project.stacked !== stacked.value) view = switchLayout(value, project);
    else apply(value);
    initialViewport.value = view?.viewport;
    initialWidth = view?.canvasWidth;
    undoStack.length = redoStack.length = 0;
    typing = false;
    saveState.value = persisted ? 'saved' : 'new';
    loaded.value = true;
    try { localStorage.setItem(activeKey, project.id); } catch { /* Optional last-project hint. */ }
    if (mounted) {
      void flow.setViewport(view?.viewport ?? origin);
      void nextTick(() => {
        if (!isCurrent(project.id)) return;
        flow.updateNodeInternals();
        if (nodes.value.every(n => n.dimensions.width)) onMeasured();
      });
    }
  }
  async function change(action: 'new' | 'copy' | 'delete' | 'switch', arg?: string) {
    if (switching.value || running.value || !loaded.value) return;
    switching.value = true;
    try {
      await nextTick();
      if (action === 'delete') {
        const id = active.value.id;
        clearTimeout(timer);
        timer = undefined;
        revision++;
        await canvases.remove(id, user);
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
      const project = blank(arg);
      if (action === 'copy') {
        const { id, title, createdAt, updatedAt } = project;
        Object.assign(project, snapshot(), { id, title, createdAt, updatedAt });
      }
      open(project, false);
      await save();
    } catch (error) {
      if (action === 'delete' && saveState.value === 'saving') schedule();
      notify(error instanceof Error ? error.message : t('请重试。'));
    } finally { switching.value = false; }
  }
  function rename(title: string) {
    active.value = { ...active.value, title };
    schedule();
  }
  async function load() {
    if (switching.value || loaded.value) return;
    switching.value = true;
    try {
      const list = await canvases.list(user);
      if (disposed) return;
      projects.value = list;
      let last: string | null = null;
      try { last = localStorage.getItem(activeKey); } catch { /* Use latest. */ }
      open(list.find(p => p.id === last) ?? list[0] ?? blank(), !!list.length);
    } catch (error) {
      saveState.value = 'unreadable';
      saveError.value = error instanceof Error ? error.message : t('无法读取画布，原始记录已保留。');
    } finally {
      switching.value = false;
      if (loaded.value && pendingImport) void mergeImported();
    }
  }
  async function mergeImported() {
    pendingImport = !loaded.value;
    if (pendingImport) return;
    try {
      const list = await canvases.list(user);
      if (disposed) return;
      const added = list.filter(row => row.id !== active.value.id && !projects.value.some(p => p.id === row.id));
      projects.value = [...projects.value, ...added];
      if (added.length) notify(t('已导入 {n} 个画布，可在项目列表中打开。', { n: added.length }));
    } catch { notify(t('项目列表更新失败，请重新加载。')); }
  }
  function imported(event: Event) { if (user && (event as CustomEvent).detail === user) void mergeImported(); }
  onMounted(() => {
    window.addEventListener('pagehide', flush);
    window.addEventListener('olai:canvas-import', imported);
    void load();
  });
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('olai:canvas-import', imported);
    flush();
    disposed = true;
  });
  return { flow, stacked, initialViewport, onMeasured, loaded, saveState, saveError, save, load, fit, focus, editing,
    undoStack, redoStack, history, active, projects, switching, change, rename, isCurrent, running, beginRun, endRun, graph };
}
