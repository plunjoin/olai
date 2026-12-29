<template>
  <section class="commerce-canvas video-canvas" :aria-label="t('短片工坊')">
    <header class="workspace-toolbar canvas-header">
      <h1>
        <span class="canvas-brand">{{ t('短片工坊') }}</span>
        <button class="canvas-project" @click="projectMenu = true">
          <FolderOpen :size="18" /><span>{{ active.title }}</span><ChevronDown :size="16" />
        </button>
      </h1>
      <span class="canvas-save" role="status">{{ saveState === 'saving' ? t('保存中…') : saveState === 'failed' ? t('保存失败') : t('已自动保存') }}</span>
      <div class="canvas-actions">
        <button :disabled="!undoStack.length" :aria-label="t('撤销')" @click="undoRedo(true)"><Undo2 :size="18" /></button>
        <button :disabled="!redoStack.length" :aria-label="t('重做')" @click="undoRedo(false)"><Redo2 :size="18" /></button>
        <button class="canvas-design" @click="designOpen = !designOpen" :aria-pressed="designOpen">
          <FileText :size="16" />{{ t('设计稿') }}
        </button>
      </div>
    </header>
    <input ref="mediaInput" hidden type="file" accept="image/*,video/*" @change="attachMedia" />
    <input ref="keyframeInput" hidden type="file" accept="image/*" @change="attachKeyframe" />

    <FilmWorkshopPanel
      v-if="loaded && !activeLegacy && designOpen"
      class="video-design-drawer"
      :project="active"
      :busy="busy"
      @change="onWorkshopChange"
      @generate-music="generateWorkshopMusic"
      @upload-music="uploadWorkshopMusic"
      @upload-element-ref="uploadElementRef"
      @generate-element-sheet="generateElementSheets"
      @link-element="linkElementToShots"
      @unlink-element="unlinkElementFromShots"
      :sheet-running-ids="sheetRunningIds"
      :sheet-errors="sheetErrors"
      :selected-shots="selectedShotCount"
      @generate-script="generateWorkshopScript"
      @generate-shots="generateWorkshopShotList()"
      @generate-keyframes="generateWorkshopKeyframes"
      :script-notice="scriptNotice"
      :missing-keyframes="keyframeCounts.missing"
      :failed-keyframes="keyframeCounts.failed"
      :shot-count="keyframeCounts.total"
    />

    <div v-if="activeLegacy" class="video-legacy-panel">
      <p>{{ t('这是旧版短片项目。') }}</p>
      <button class="canvas-primary" @click="closeLegacy">{{ t('返回短片工坊') }}</button>
      <VideoWorkflow @exit="closeLegacy" />
    </div>

    <div v-else-if="loaded" class="studio-layout">
      <aside class="studio-column studio-column-left">
        <FilmShotList
          :shots="shots"
          :film="activeFilm"
          :selected-id="selectedShotId"
          :film-selected="filmSelected"
          :busy="busy"
          :batch-hint="batchHint"
          @select="selectShot"
          @select-film="selectFilm"
          @add-shot="addShotToFilm"
          @generate-missing="generateMissingShots"
          @retry-failed="() => activeFilm && retryFailedShots(activeFilm.id)"
        />
        <FilmLibraryPanel
          :workshop="workshop"
          :nodes="graphNodes()"
          :busy="busy"
          :sheet-running-ids="sheetRunningIds"
          :sheet-errors="sheetErrors"
          @change="onWorkshopChange"
          @generate-element-sheet="generateElementSheets"
          @upload-element-ref="uploadElementRef"
          @link-element="linkElementToShots"
          @unlink-element="unlinkElementFromShots"
        />
      </aside>

      <main class="studio-column studio-column-center">
        <section class="studio-card studio-preview" :aria-label="t('视频')">
          <header class="studio-card-head">
            <h2>{{ t('视频') }}</h2>
            <span class="studio-card-sub">{{ previewCaption }}</span>
          </header>
          <div class="studio-preview-stage">
            <span v-if="previewBadge" class="studio-preview-badge">{{ previewBadge }}</span>
            <video
              v-if="previewUrl"
              ref="previewEl"
              class="studio-preview-video"
              :src="previewUrl"
              controls
              playsinline
              preload="metadata"
            />
            <button
              v-else
              type="button"
              class="studio-preview-play"
              :aria-label="t('播放')"
              @click="playPreview"
            >
              <Play :size="26" aria-hidden="true" />
            </button>
            <p v-if="!previewUrl" class="studio-preview-hint">{{ previewHint }}</p>
          </div>
        </section>

        <FilmTimeline
          :film="activeFilm"
          :nodes="graphNodes()"
          :edges="graphEdges()"
          :busy="busy"
          :include-subtitles="workshop.includeSubtitles !== false"
          :progress="activeFilm?.status === 'running' ? progress : ''"
          :target-seconds="activeFilm?.params.targetSeconds ?? 16"
          :selected-id="selectedShotId"
          :film-selected="filmSelected"
          @reorder="(shotId, direction) => reorderShot(activeFilm!.id, shotId, direction)"
          @remove="removeTimelineShot"
          @trim="onTimelineTrim"
          @dialogue="onTimelineDialogue"
          @toggle-subtitles="toggleFilmSubtitles"
          @export-srt="exportFilmSRT(activeFilm!.id)"
          @select="selectShot"
          @select-film="selectFilm"
        />
        <section v-if="qcNotices.length || qcPairs.length" class="studio-card studio-qc" :aria-label="t('成片检查')">
          <header class="studio-card-head">
            <h2>{{ t('成片检查') }}</h2>
          </header>
          <ul v-if="qcNotices.length" class="studio-qc-list">
            <li v-for="(item, index) in qcNotices" :key="index">{{ item }}</li>
          </ul>
          <div v-for="pair in qcPairs" :key="pair.shotId" class="studio-qc-pair">
            <p class="studio-qc-pair-title">{{ pair.label }}</p>
            <div class="studio-qc-frames">
              <figure>
                <img :src="pair.previousUrl" :alt="t('上一镜末帧')" />
                <figcaption>{{ t('上一镜末帧') }}</figcaption>
              </figure>
              <figure>
                <img :src="pair.currentUrl" :alt="t('本镜首帧')" />
                <figcaption>{{ t('本镜首帧') }}</figcaption>
              </figure>
            </div>
          </div>
        </section>
      </main>

      <aside class="studio-column studio-column-right">
        <FilmShotDetail
          :shot="selectedShot"
          :film="activeFilm"
          :film-selected="filmSelected"
          :elements="workshop.elements || []"
          :busy="busy"
          :keyframe-running="keyframeRunningIds.includes(selectedShotId)"
          :video-mode="selectedShotMode"
          :shot-number="selectedShotNumber"
          :video-models="videoModels"
          :can-board="canBoardFilm"
          :has-script="!!workshop.script?.trim()"
          @run="runNode"
          @upload="chooseUpload"
          @duplicate="duplicateNode"
          @download="downloadNode"
          @remove="removeTimelineShot"
          @rename="renameShot"
          @board="boardFilm"
          @shot-list="generateWorkshopShotList()"
          @generate-keyframe="generateShotKeyframe"
          @upload-keyframe="chooseKeyframe"
          @attach-ref="chooseAttachRef"
          @remove-attachment="removeAttachment"
        />
      </aside>
    </div>

    <VideoCanvasProjects v-if="projectMenu" :active="active" :projects="projects" :legacy-projects="legacyProjects" @close="projectMenu = false" @action="projectAction" @open-legacy="openLegacy" />
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronDown, FileText, FolderOpen, Play, Redo2, Undo2 } from 'lucide-vue-next';
import { t } from '../lib/i18n';
import { useVideoCanvasStore } from '../lib/videoCanvasStore';
import { FILM_LIMITS, assignFilmBoard, createFilmNode, filmFedBy, filmRefs, filmShotSpan, filmShotsToGenerate, newFilmAttachmentId, newFilmEdgeId, nextFilmShotAnchor, planFilmAssembly, planFilmGeneration, previousFilmShot, reorderFilmShot, shotAttachments, shotLibraryGate, checkShotDurationSum, vacantFilmPosition, type FilmBoardShot, type FilmNode, type FilmShotAttachment } from '../lib/filmCanvas';
import { analyzeReferenceVideo } from '../lib/filmRefAnalyze';
import { base64Blob, generateAudio, generateImage, generateVideo, mediaOutputs, publicServiceError, request, videoContent } from '../lib/api';
import { pollTaskVideo } from '../lib/videoTask';
import {
  buildShotQcIssues, checkAssembledDuration, resolveContinuousExtend, sampleShotFrames, storyBeatCoverage,
} from '../lib/filmContinuity';
import { uploadMedia, registerStoredBlob } from '../lib/mediaStorage';
import { assembleWorkflowVideo, exportWorkflowSRT } from '../lib/workflowAssemble';
import {
  captureVideoLastFrame, composeReferenceSheet, parseWorkshopScript, parseWorkshopShotList, workshopElementsForApi,
  elementSheetPrompt, workshopOf, workshopShotPayload, workshopStyleForApi, type FilmWorkshop,
} from '../lib/filmWorkshop';
import { account, modelCatalog, status } from '../composables/studio';
import { confirmAction, promptAction } from '../composables/dialog';
import { downloadBlob, notify } from '../composables/ui';
import VideoCanvasProjects from './canvas/VideoCanvasProjects.vue';
import FilmWorkshopPanel from './canvas/FilmWorkshopPanel.vue';
import FilmShotList from './canvas/FilmShotList.vue';
import FilmShotDetail from './canvas/FilmShotDetail.vue';
import FilmLibraryPanel from './canvas/FilmLibraryPanel.vue';
import FilmTimeline from './canvas/FilmTimeline.vue';
import VideoWorkflow from './VideoWorkflow.vue';
import '../styles/canvas.css';
import '../styles/studio.css';

const props = defineProps<{ userId?: string; videoMode?: 'chat' | 'task' }>();
const store = useVideoCanvasStore(props.userId ?? null);
const { flow, loaded, active, projects, legacyProjects, activeLegacy, saveState, undoStack, redoStack, history, change, rename, openLegacy, closeLegacy, beginRun, endRun, patchWorkshop } = store;
const { nodes, edges, addEdges, removeEdges } = flow;
const videoMode = computed(() => props.videoMode === 'chat' || props.videoMode === 'task' ? props.videoMode : status.value.videoMode);
const videoModels = computed(() => modelCatalog.value.filter(model => model.kind === 'video' && model.id));
function filmAlias(node: FilmNode) {
  const fed = node.kind === 'video' ? filmFedBy(node.id, graphNodes(), graphEdges()) : undefined;
  const alias = fed?.params.modelId || '';
  return videoModels.value.some(model => model.id === alias) ? alias : '';
}
function shotMode(node: FilmNode) {
  const alias = filmAlias(node);
  if (!alias) return videoMode.value;
  return status.value.videoModeForModel?.[alias] || videoMode.value;
}
const projectMenu = ref(false); const uploadingId = ref(''); const attachTarget = ref<{ nodeId: string; kind: 'image' | 'video' } | null>(null); const keyframeTarget = ref(''); const mediaInput = ref<HTMLInputElement>(); const keyframeInput = ref<HTMLInputElement>(); const running = ref<AbortController | null>(null); const progress = ref('');
const scriptNotice = ref('');
const keyframeRunningIds = ref<string[]>([]);
const designOpen = ref(false);
const selectedShotId = ref('');
const batchHint = ref('');
const qcNotices = ref<string[]>([]);
const qcPairs = ref<Array<{ shotId: string; label: string; previousUrl: string; currentUrl: string }>>([]);

const previewEl = ref<HTMLVideoElement | null>(null);
const busy = computed(() => !!running.value || !!uploadingId.value);
function graphNodes() { return nodes.value.map(n => n.data as FilmNode); }
function graphEdges() { return edges.value.map(e => ({ id: e.id, from: e.source, to: e.target })); }

const keyframeCounts = computed(() => {
  const shots = graphNodes().filter(node => node.kind === 'video');
  let missing = 0;
  let failed = 0;
  for (const shot of shots) {
    if (shot.keyframeStatus === 'failed') failed += 1;
    else if (!shot.keyframeUrl && !shot.keyframeBlob) missing += 1;
  }
  return { total: shots.length, missing, failed };
});
function soleFilm() {
  const films = nodes.value.map(node => node.data as FilmNode).filter(node => node.kind === 'film');
  return films.length === 1 ? films[0] : undefined;
}
function duplicateNode(id: string) {
  const source = nodes.value.find(node => node.id === id)?.data as FilmNode | undefined;
  if (!source || source.kind !== 'video' || busy.value) return;
  const spot = vacantFilmPosition(nodes.value, { x: source.x + 40, y: source.y + 40 }, 'video');
  const data = createFilmNode('video', spot.x, spot.y);
  data.title = t('{title} 副本', { title: source.title.slice(0, 90) });
  data.prompt = source.prompt;
  data.params = { ...source.params };
  if (source.framing) data.framing = source.framing;
  if (source.cameraMovement) data.cameraMovement = source.cameraMovement;
  if (source.dramaAnalysis) data.dramaAnalysis = source.dramaAnalysis;
  if (source.dialogue) data.dialogue = source.dialogue;
  if (source.soundNotes) data.soundNotes = source.soundNotes;
  if (source.elementIds?.length) data.elementIds = [...source.elementIds];
  if (source.usePreviousFrame !== undefined) data.usePreviousFrame = source.usePreviousFrame;
  if (source.keyframeUrl || source.keyframeBlob) {
    data.keyframeUrl = source.keyframeUrl;
    data.keyframeBlob = source.keyframeBlob;
    data.keyframeStatus = source.keyframeStatus;
  }
  if (source.attachments?.length) data.attachments = source.attachments.map(item => ({ ...item, id: newFilmAttachmentId() }));
  const filmTargets = graphEdges().filter(edge => edge.from === source.id && graphNodes().some(node => node.id === edge.to && node.kind === 'film'));
  const film = filmTargets.length ? graphNodes().find(node => node.id === filmTargets[0].to) : undefined;
  if (film?.params.ratio === '16:9' || film?.params.ratio === '9:16') data.params.ratio = film.params.ratio;
  flow.addNodes({ id: data.id, type: 'video', position: spot, data });
  if (filmTargets.length) addEdges(filmTargets.map(edge => ({ id: newFilmEdgeId(), source: data.id, target: edge.to })));
}
function reorderShot(filmId: string, shotId: string, direction: -1 | 1) {
  if (busy.value) return;
  const current = graphEdges();
  const next = reorderFilmShot(graphNodes(), current, filmId, shotId, direction);
  if (!next) return;
  // setEdges rebuilds every edge at once and Vue Flow drops the ones it already rendered.
  // Remove and add so the new order survives.
  // 只删掉再追加被交换的两条边时，它们会被放到数组末尾，前面的分镜顺序就乱了。
  // 全部移除后按目标顺序重新加入，边的先后才和 next 一致。
  removeEdges(current.map(edge => edge.id));
  addEdges(next.map(edge => ({ id: edge.id, source: edge.from, target: edge.to })));
  const film = nodes.value.find(item => item.id === filmId)?.data as FilmNode | undefined;
  if (film?.kind === 'film') {
    film.mediaBlob = undefined;
    film.mediaUrl = undefined;
    (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
  }
  scheduleAutoAssemble(filmId);
}
function addShot(filmId: string) {
  if (busy.value) return;
  const film = nodes.value.find(node => node.id === filmId)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film') return;
  const videos = graphEdges()
    .filter(edge => edge.to === filmId)
    .map(edge => graphNodes().find(node => node.id === edge.from))
    .filter((node): node is FilmNode => node?.kind === 'video');
  const last = videos[videos.length - 1];
  const lastFlow = last ? nodes.value.find(node => node.id === last.id) : undefined;
  const anchor = lastFlow
    ? nextFilmShotAnchor({ x: lastFlow.position.x, y: lastFlow.position.y, dimensions: lastFlow.dimensions, data: lastFlow.data as FilmNode }, 'video')
    : last
      ? nextFilmShotAnchor(last, 'video')
      : { x: film.x - 368, y: film.y };
  const spot = vacantFilmPosition(nodes.value, anchor, 'video');
  const data = createFilmNode('video', spot.x, spot.y);
  data.title = t('分镜 {index}', { index: nodes.value.filter(node => (node.data as FilmNode).kind === 'video').length + 1 });
  data.params = { ...data.params, ratio: film.params.ratio === '16:9' ? '16:9' : '9:16' };
  flow.addNodes({ id: data.id, type: 'video', position: spot, data });
  addEdges({ id: newFilmEdgeId(), source: data.id, target: filmId });
}
function readBoard(text: string, min: number, max: number, limit = FILM_LIMITS.boardShots): { shots: FilmBoardShot[]; capped: boolean } {
  const match = text.match(/\[[\s\S]*\]/);
  const parsed = JSON.parse(match ? match[0] : text);
  if (!Array.isArray(parsed)) throw new Error(t('分镜没有拆出来，请重试。'));
  const shots: FilmBoardShot[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    const prompt = typeof source.prompt === 'string' ? source.prompt.trim() : '';
    const seconds = Number(source.seconds);
    if (!prompt || !Number.isInteger(seconds) || seconds < min || seconds > max) continue;
    shots.push({ prompt: prompt.slice(0, FILM_LIMITS.text), seconds });
    if (shots.length === limit) break;
  }
  if (shots.length < 1) throw new Error(t('分镜没有拆出来，请重试。'));
  return { shots, capped: parsed.length > shots.length };
}
async function boardFilm(id: string) {
  const film = nodes.value.find(node => node.id === id)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film' || busy.value) return;
  if (!film.content.trim() && !active.value.workshop?.script?.trim() && !active.value.workshop?.idea?.trim()) return;
  const alias = film.params.modelId && videoModels.value.some(model => model.id === film.params.modelId) ? film.params.modelId : '';
  const mode = alias ? (status.value.videoModeForModel?.[alias] || videoMode.value) : videoMode.value;
  const bounds = mode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds;
  const controller = new AbortController();
  running.value = controller;
  film.status = 'running';
  film.error = '';
  beginRun();
  try {
    const idea = [active.value.workshop?.script?.trim(), active.value.workshop?.idea?.trim(), film.content.trim()].filter(Boolean).join('\n\n') || film.content.trim();
    const room = Math.max(2, FILM_LIMITS.nodes - graphNodes().length + graphEdges().filter(edge => edge.to === film.id).length);
    const batchLimit = Math.min(FILM_LIMITS.boardShots, room);
    const allShots: FilmBoardShot[] = [];
    let offset = 0;
    let capped = true;
    let rounds = 0;
    while (capped && allShots.length < room && rounds < 4) {
      rounds += 1;
      const response = await request('chat/completions', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          action: 'film-board',
          idea: offset
            ? idea + '\n\n' + t('已有分镜 {count} 段，请从第 {next} 段继续拆，不要重复前面的分镜。', { count: offset, next: offset + 1 })
            : idea,
          targetLength: film.params.targetSeconds ?? 16,
          minSeconds: bounds.min,
          maxSeconds: bounds.max,
          styleBible: active.value.workshop?.styleBible,
          elements: active.value.workshop?.elements || [],
        }),
      });
      const body = await response.json();
      const text = body?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new Error(t('分镜没有拆出来，请重试。'));
      const remain = Math.min(batchLimit, room - allShots.length);
      const board = readBoard(text, bounds.min, bounds.max, remain);
      if (!board.shots.length) break;
      const seen = new Set(allShots.map(shot => shot.prompt));
      const fresh = board.shots.filter(shot => !seen.has(shot.prompt));
      if (!fresh.length) {
        capped = false;
        break;
      }
      allShots.push(...fresh);
      offset = allShots.length;
      capped = board.capped && fresh.length === board.shots.length;
      if (!board.capped) break;
      progress.value = t('继续拆分镜…已有 {count} 段', { count: allShots.length });
    }
    if (allShots.length < 2) throw new Error(t('分镜没有拆出来，请重试。'));
    const board = { shots: allShots, capped };
    const assignment = assignFilmBoard(film.id, graphNodes(), graphEdges(), board.shots, room);
    const overwrites = assignment.write.some(item => {
      const shot = graphNodes().find(node => node.id === item.id);
      return !!shot?.prompt.trim() && shot.prompt.trim() !== item.prompt;
    });
    if (overwrites) {
      const accepted = await confirmAction(t('拆成这些分镜'), t('会改掉还没有视频的分镜提示词。'), t('继续拆分镜'), false);
      if (!accepted) { film.status = 'idle'; return; }
    }
    const ratio = film.params.ratio === '16:9' ? '16:9' : '9:16';
    for (const item of assignment.write) {
      const shot = graphNodes().find(node => node.id === item.id);
      if (!shot) continue;
      shot.prompt = item.prompt;
      shot.params = { ...shot.params, duration: item.seconds, ratio };
      shot.status = 'idle';
      shot.error = '';
    }
    let anchor = graphEdges()
      .filter(edge => edge.to === film.id)
      .map(edge => graphNodes().find(node => node.id === edge.from))
      .filter((node): node is FilmNode => node?.kind === 'video')
      .at(-1);
    for (const item of assignment.add) {
      const place = anchor
        ? nextFilmShotAnchor(anchor, 'video')
        : { x: film.x - 368, y: film.y };
      const spot = vacantFilmPosition(nodes.value, place, 'video');
      const data = createFilmNode('video', spot.x, spot.y);
      data.title = t('分镜 {index}', { index: nodes.value.filter(node => (node.data as FilmNode).kind === 'video').length + 1 });
      data.prompt = item.prompt;
      data.params = { ...data.params, duration: item.seconds, ratio };
      flow.addNodes({ id: data.id, type: 'video', position: spot, data });
      addEdges({ id: newFilmEdgeId(), source: data.id, target: film.id });
      anchor = data;
    }
    if (assignment.clear.length) flow.removeNodes(assignment.clear);
    film.status = 'success';
    const durationCheck = checkShotDurationSum(
      assignment.write.map(item => ({ params: { duration: item.seconds } })).concat(
        assignment.add.map(item => ({ params: { duration: item.seconds } })),
      ),
      film.params.targetSeconds ?? 16,
    );
    const durationNote = durationCheck.ok ? '' : durationCheck.message;
    film.error = [
      board.capped ? t('画布节点将满，已写入 {count} 段分镜。还可再拆一次继续往后。', { count: allShots.length }) : '',
      durationNote,
    ].filter(Boolean).join(' ');
    if (durationNote) notify(durationNote);
  } catch (error) {
    if (!controller.signal.aborted) {
      film.status = 'failed';
      film.error = error instanceof Error ? error.message : t('分镜没有拆出来，请重试。');
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
  }
}
// 只移除这一条连线。setEdges 会整体重建连线，Vue Flow 会丢掉画面上其他已经画出来的边。
function disconnect(target: string, from: string) { const ids = edges.value.filter(e => e.source === from && e.target === target).map(e => e.id); if (ids.length) removeEdges(ids); }
async function projectAction(action: 'new'|'copy'|'delete'|'switch'|'rename', id?: string) { projectMenu.value = false; if (action === 'switch' || action === 'delete' || action === 'new' || action === 'copy') await change(action, id); else if (action === 'rename') rename(window.prompt(t('画布名称'), active.value.title) || active.value.title); }
function chooseUpload(id: string) { attachTarget.value = null; uploadingId.value = id; if (mediaInput.value) { mediaInput.value.accept = 'image/*,video/*'; mediaInput.value.click(); } }
function chooseAttachRef(id: string, kind: 'image' | 'video') {
  const node = nodes.value.find(n => n.id === id)?.data as FilmNode | undefined;
  if (!node || shotAttachments(node).length >= FILM_LIMITS.shotAttachments) return;
  uploadingId.value = '';
  uploadingId.value = '';
  attachTarget.value = { nodeId: id, kind };
  if (mediaInput.value) {
    mediaInput.value.accept = kind === 'image' ? 'image/*' : 'video/*';
    mediaInput.value.click();
  }
}
function removeAttachment(nodeId: string, attachmentId: string) {
  const node = nodes.value.find(n => n.id === nodeId)?.data as FilmNode | undefined;
  if (!node?.attachments) return;
  node.attachments = node.attachments.filter(item => item.id !== attachmentId);
}
/** 用户换上了新的媒体：这一段按完成处理，清掉之前的失败或「上次生成被中断」提示。 */
function markMediaReplaced(node: FilmNode) { node.status = 'success'; node.error = ''; }
async function attachMedia(event: Event) { const file = (event.target as HTMLInputElement).files?.[0]; (event.target as HTMLInputElement).value = ''; const target = attachTarget.value; attachTarget.value = null; if (target) { const node = nodes.value.find(n => n.id === target.nodeId)?.data as FilmNode | undefined; if (!file || !node) return; if (shotAttachments(node).length >= FILM_LIMITS.shotAttachments) { notify(t('分镜参考最多 {max} 个，当前有 {count} 个。', { max: FILM_LIMITS.shotAttachments, count: shotAttachments(node).length })); return; } const isImage = file.type.startsWith('image/'); const isVideo = file.type.startsWith('video/'); if (target.kind === 'image' && !isImage) { notify(t('请选择图片文件。')); return; } if (target.kind === 'video' && !isVideo) { notify(t('请选择视频文件。')); return; } try { const item: FilmShotAttachment = { id: newFilmAttachmentId(), kind: target.kind, mediaBlob: file }; item.mediaUrl = await uploadMedia(file, `${active.value.id}-${node.id}-${item.id}`, account.value.user?.id || null); registerStoredBlob(file, item.mediaUrl); node.attachments = [...shotAttachments(node), item]; } catch (e) { notify(e instanceof Error ? e.message : t('媒体上传失败')); } return; } const id = uploadingId.value; uploadingId.value = ''; const node = nodes.value.find(n => n.id === id)?.data as FilmNode | undefined; if (!file || !node) return; try { const blob = file; node.mediaBlob = blob;
    // 文件已在内存里。保存到媒体存储失败（503）时视频仍然可用，也要清掉旧的失败或中断提示。
    markMediaReplaced(node); node.mediaUrl = await uploadMedia(blob, `${active.value.id}-${id}-media`, account.value.user?.id || null); registerStoredBlob(blob, node.mediaUrl); } catch (e) { notify(e instanceof Error ? e.message : t('媒体上传失败')); } }
async function loadBlob(node: FilmNode, signal: AbortSignal) {
  if (node.mediaBlob instanceof Blob) return node.mediaBlob;
  if (!node.mediaUrl) throw new Error(t('分镜 {index}「{title}」还没有视频。', { index: '', title: node.title }));
  const response = await fetch(node.mediaUrl, { signal });
  if (!response.ok) throw new Error(t('无法读取镜头 {number} 的视频。', { number: node.title }));
  return response.blob();
}
async function ensureReferenceAnalyses(node: FilmNode, signal: AbortSignal) {
  if (node.kind !== 'video') return;
  for (const item of shotAttachments(node)) {
    if (item.kind !== 'video' || !(item.mediaUrl || item.mediaBlob) || item.analysis?.trim()) continue;
    progress.value = t('正在分析参考视频…');
    item.analysis = await analyzeReferenceVideo(item.mediaBlob || item.mediaUrl!, { note: item.note, signal });
  }
  for (const ref of filmRefs(graphNodes(), graphEdges(), node.id)) {
    if (ref.node.kind !== 'video' || !(ref.node.mediaUrl || ref.node.mediaBlob) || ref.node.analysis?.trim()) continue;
    progress.value = t('正在分析参考视频…');
    ref.node.analysis = await analyzeReferenceVideo(ref.node.mediaBlob || ref.node.mediaUrl!, { note: ref.node.content, signal });
  }
}
async function executeNode(node: FilmNode, signal: AbortSignal, extendFrom?: string, forcePreviousFrame?: boolean) {
  if (node.kind === 'video') await ensureReferenceAnalyses(node, signal);
  const workshop = active.value.workshop;
  const plan = planFilmGeneration(node, graphNodes(), graphEdges(), shotMode(node), workshop, extendFrom, forcePreviousFrame);
  if (!plan.ok) throw new Error(plan.reason);
  if (plan.kind === 'image') {
    const refsBlobs = await Promise.all(plan.references.map(item => item.mediaBlob || fetch(item.mediaUrl!, { signal }).then(response => response.blob())));
    const out = mediaOutputs(await (await generateImage({ prompt: plan.prompt, aspectRatio: plan.ratio, imageSize: plan.imageSize, referenceImages: refsBlobs, signal })).json(), 'image')[0];
    if (!out) throw new Error(t('没有生成图片。'));
    const imageBlob = out.base64 ? new Blob([Uint8Array.from(atob(out.base64), c => c.charCodeAt(0))], { type: out.mime }) : await fetch(out.url!, { signal }).then(response => response.blob());
    node.mediaBlob = imageBlob;
    // 图片已经生成。保存到媒体存储失败时仍保留内存里的图片并记为完成。
    node.mediaUrl = undefined;
    try {
      node.mediaUrl = await uploadMedia(imageBlob, `${active.value.id}-${node.id}-out`, account.value.user?.id || null);
      registerStoredBlob(imageBlob, node.mediaUrl);
    } catch (error) {
      if (signal.aborted) throw error;
      node.mediaUrl = undefined;
    }
  } else if (plan.kind === 'video') {
    const alias = filmAlias(node);
    const mode = shotMode(node);
    let frameBlob: Blob | undefined;
    if (plan.extendFrom) {
      frameBlob = undefined;
    } else {
      const sources = (plan.frames?.length ? plan.frames : (plan.frame ? [plan.frame] : []));
      const layerBlobs: Array<{ blob: Blob; label: string }> = [];
      for (const source of sources) {
        const label = source.title || t('参考图');
        const needsLastFrame = !!source.captureLastFrame
          || !!source.mediaBlob?.type?.startsWith('video/')
          || !!(source.mediaUrl && /\.(mp4|webm|mov)(\?|$)/i.test(source.mediaUrl));
        if (needsLastFrame) {
          progress.value = t('正在抽取上一镜末帧…');
          const prevSource = source.mediaBlob || source.mediaUrl;
          if (!prevSource) throw new Error(t('无法读取上一镜视频。'));
          layerBlobs.push({ blob: await captureVideoLastFrame(prevSource, signal), label: label || t('上一镜末帧') });
          continue;
        }
        if (source.mediaBlob) layerBlobs.push({ blob: source.mediaBlob, label });
        else if (source.mediaUrl) layerBlobs.push({ blob: await fetch(source.mediaUrl, { signal }).then(r => r.blob()), label });
      }
      if (!layerBlobs.length) {
        frameBlob = undefined;
      } else if (layerBlobs.length > 1 || plan.composeSheet) {
        progress.value = t('正在合成参考拼图…');
        frameBlob = await composeReferenceSheet(layerBlobs, signal);
      } else {
        frameBlob = layerBlobs[0].blob;
      }
    }
    // 对话模式的视频接口不收参考图，带上会被判为无效。任务模式才上传参考图。
    const inputImage = mode === 'task' ? frameBlob : undefined;
    if (mode === 'chat') {
      const chatNote = t('当前对话模式不会使用参考图，本镜只按提示词生成。');
      progress.value = chatNote;
      batchHint.value = chatNote;
    }
    const response = await generateVideo({
      prompt: plan.prompt,
      options: plan.extendFrom && mode === 'task'
        ? { aspect_ratio: plan.ratio, resolution: plan.resolution }
        : { aspect_ratio: plan.ratio, seconds: plan.seconds, resolution: plan.resolution },
      inputImage,
      extendFrom: mode === 'task' ? plan.extendFrom : undefined,
      signal,
      context: alias ? { modelId: alias } : undefined,
    });
    const task = await response.json();
    const blob = (mode === 'task' || plan.extendFrom)
      ? await pollTaskVideo(task, { request, videoContent }, signal)
      : await fetch(mediaOutputs(task, 'video')[0].url!, { signal }).then(item => item.blob());
    node.mediaBlob = blob;
    // 视频已经生成。保存到媒体存储失败（例如存储暂不可用）时仍保留内存里的视频并记为完成，
    // 否则这一段会停在 running，下次打开被当成「上次生成被中断」标成失败。
    node.mediaUrl = undefined;
    try {
      node.mediaUrl = await uploadMedia(blob, `${active.value.id}-${node.id}-out`, account.value.user?.id || null);
      registerStoredBlob(blob, node.mediaUrl);
    } catch (error) {
      if (signal.aborted) throw error;
      node.mediaUrl = undefined;
    }
    if (typeof task?.id === 'string' && task.id) node.videoRemoteId = task.id;
  } else {
    const response = await request('chat/completions', { method: 'POST', signal, body: JSON.stringify({ action: 'chat', messages: [{ role: 'user', content: plan.prompt }] }) });
    node.content = (await response.json()).choices?.[0]?.message?.content || '';
  }
  node.status = 'success';
  node.error = '';
}

async function mediaSourceOf(node: FilmNode | undefined | null): Promise<Blob | string | undefined> {
  if (!node) return undefined;
  if (node.mediaBlob instanceof Blob) return node.mediaBlob;
  if (node.mediaUrl) return node.mediaUrl;
  return undefined;
}

async function inspectGeneratedShot(node: FilmNode, signal?: AbortSignal) {
  if (node.kind !== 'video' || !(node.mediaBlob || node.mediaUrl)) return;
  const previous = previousFilmShot(node.id, graphNodes(), graphEdges());
  const index = shots.value.findIndex(shot => shot.id === node.id) + 1;
  const shotIndex = Math.max(1, index);
  let pixelSample: { edgeBrightness?: number; centerDelta?: number } | undefined;
  let pair: { shotId: string; label: string; previousUrl: string; currentUrl: string } | undefined;
  try {
    const current = await mediaSourceOf(node);
    const prevSource = await mediaSourceOf(previous);
    if (current) {
      const sampled = await sampleShotFrames({ current, previous: prevSource, signal });
      pixelSample = { edgeBrightness: sampled.edgeBrightness, centerDelta: sampled.centerDelta };
      if (sampled.previousLastFrame) {
        pair = {
          shotId: node.id,
          label: t('分镜 {index}', { index: shotIndex }),
          previousUrl: URL.createObjectURL(sampled.previousLastFrame),
          currentUrl: URL.createObjectURL(sampled.firstFrame),
        };
      }
    }
  } catch {
    qcNotices.value = [...qcNotices.value, t('分镜 {index} 的画面抽帧没有完成，请手动对照上一镜末帧和本镜首帧。', { index: shotIndex })];
  }
  const issues = buildShotQcIssues({ shot: node, previous, shotIndex, pixelSample });
  const messages = issues.map(item => item.message);
  messages.push(t('分镜 {index} 的乱码或烧字无法自动可靠识别，请并排查看上一镜末帧和本镜首帧。', { index: shotIndex }));
  qcNotices.value = [...qcNotices.value, ...messages];
  if (pair) {
    const old = qcPairs.value.find(item => item.shotId === node.id);
    if (old) {
      URL.revokeObjectURL(old.previousUrl);
      URL.revokeObjectURL(old.currentUrl);
    }
    qcPairs.value = [...qcPairs.value.filter(item => item.shotId !== node.id), pair];
  }
}

async function resolveShotExtend(node: FilmNode): Promise<{ extendFrom?: string; note: string; forcePreviousFrame: boolean }> {
  const workshop = workshopOf(active.value);
  const mode = shotMode(node);
  const previous = previousFilmShot(node.id, graphNodes(), graphEdges());
  const resolved = resolveContinuousExtend({
    useContinuousShot: !!workshop.useContinuousShot,
    videoMode: mode,
    previousRemoteId: previous?.videoRemoteId,
  });
  const previousHasVideo = !!(previous?.mediaUrl || previous?.mediaBlob);
  let note = resolved.note;
  let forcePreviousFrame = false;
  if (resolved.fallbackToPreviousFrame) {
    if (mode === 'chat') {
      note = t('当前对话模式不会使用参考图，连续长镜头也不能续写，本镜只按提示词生成。');
    } else if (previousHasVideo) {
      forcePreviousFrame = true;
      note = t('当前模式或模型不能续写长镜头，已改用上一镜真实末帧作为本镜起始画面。');
    } else {
      note = t('当前模式或模型不能续写长镜头，且上一镜还没有视频，无法改用上一镜末帧。');
    }
  }
  if (note) batchHint.value = note;
  return { extendFrom: resolved.extendFrom, note, forcePreviousFrame };
}

async function confirmLibraryGate(node: FilmNode): Promise<boolean> {
  if (node.kind !== 'video') return true;
  const gate = shotLibraryGate(node, workshopOf(active.value));
  if (!gate.block) return true;
  return confirmAction(
    t('库挂接未完成'),
    gate.message + '\n\n' + t('仍要继续生成本镜吗？建议先去左边角色库创建角色和场景并生成设定图。'),
    t('仍然生成'),
    false,
  );
}

async function runNode(id: string) {
  const node = nodes.value.find(item => item.id === id)?.data as FilmNode | undefined;
  if (!node || node.kind === 'film' || busy.value) return;
  if (!(await confirmLibraryGate(node))) return;
  const { extendFrom, forcePreviousFrame } = await resolveShotExtend(node);
  const plan = planFilmGeneration(node, graphNodes(), graphEdges(), shotMode(node), active.value.workshop, extendFrom, forcePreviousFrame);
  if (!plan.ok) { node.status = 'failed'; node.error = plan.reason; return; }
  const controller = new AbortController();
  running.value = controller;
  node.status = 'running';
  node.error = '';
  beginRun();
  try {
    await executeNode(node, controller.signal, extendFrom, forcePreviousFrame);
    if (node.kind === 'video') await inspectGeneratedShot(node, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) {
      node.status = 'failed';
      node.error = error instanceof Error ? error.message : t('生成失败');
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
    const film = filmFedBy(node.id, graphNodes(), graphEdges());
    if (film) scheduleAutoAssemble(film.id);
  }
}

/** 按成片顺序生成还没有视频的分镜，好让上一镜末帧交给下一镜。某一镜失败时保留已完成的。 */
async function generateMissingShots() {
  const film = activeFilm.value;
  if (!film || busy.value) return;
  const missing = filmShotsToGenerate(film, graphNodes(), graphEdges());
  if (!missing.length) {
    notify(t('没有可生成的缺失分镜。先写好提示词或挂上参考。'));
    return;
  }
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  batchHint.value = t('正在按顺序生成缺失分镜…');
  try {
    for (let i = 0; i < missing.length; i++) {
      const shot = missing[i];
      if (controller.signal.aborted) break;
      // 重新取节点，避免闭包里的旧引用
      const live = nodes.value.find(item => item.id === shot.id)?.data as FilmNode | undefined;
      if (!live || live.mediaUrl || live.mediaBlob) continue;
      if (!(await confirmLibraryGate(live))) {
        batchHint.value = t('已跳过未挂库的分镜，其余继续。');
        continue;
      }
      const { extendFrom, note, forcePreviousFrame } = await resolveShotExtend(live);
      progress.value = t('按顺序生成分镜 {index}/{total}', { index: i + 1, total: missing.length })
        + (note ? ' · ' + note : '');
      live.status = 'running';
      live.error = '';
      try {
        await executeNode(live, controller.signal, extendFrom, forcePreviousFrame);
        await inspectGeneratedShot(live, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) break;
        live.status = 'failed';
        live.error = error instanceof Error ? error.message : t('生成失败');
        batchHint.value = t('分镜「{title}」失败，已保留其他已完成镜头。可点「重试失败分镜」。', {
          title: live.title || t('分镜 {index}', { index: i + 1 }),
        });
      }
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
    scheduleAutoAssemble(film.id);
    if (!batchHint.value.includes('失败')) batchHint.value = t('缺失分镜已按顺序处理完毕。');
  }
}

const activeFilm = computed(() => {
  const film = graphNodes().find(node => node.kind === 'film');
  return film || null;
});

const workshop = computed(() => workshopOf(active.value));

/** 分镜顺序 = 连进成片的边的先后顺序。 */
const shots = computed<FilmNode[]>(() => {
  const film = activeFilm.value;
  if (!film) return [];
  return filmRefs(graphNodes(), graphEdges(), film.id)
    .filter(ref => ref.node.kind === 'video')
    .map(ref => ref.node);
});

const selectedShot = computed(() => shots.value.find(shot => shot.id === selectedShotId.value) || null);
const selectedShotNumber = computed(() => {
  const index = shots.value.findIndex(shot => shot.id === selectedShotId.value);
  return index >= 0 ? index + 1 : 0;
});
const selectedShotMode = computed(() => (selectedShot.value ? shotMode(selectedShot.value) : videoMode.value));
const filmSelected = computed(() => !selectedShotId.value);
const canBoardFilm = computed(() => {
  const film = activeFilm.value;
  if (!film) return false;
  return !!(film.content.trim() || workshop.value.script?.trim() || workshop.value.idea?.trim());
});

watch(shots, list => {
  if (selectedShotId.value && list.some(shot => shot.id === selectedShotId.value)) return;
  selectedShotId.value = list[0]?.id || '';
}, { immediate: true });

function selectShot(shotId: string) {
  selectedShotId.value = shotId;
}
function selectFilm() {
  selectedShotId.value = '';
}
function addShotToFilm() {
  const film = activeFilm.value;
  if (!film) return;
  addShot(film.id);
}

/** 中间预览：选中分镜就放这一段，选中成片就放成片。 */
const previewBlobUrl = ref('');
watch([selectedShot, activeFilm], () => {
  if (previewBlobUrl.value) URL.revokeObjectURL(previewBlobUrl.value);
  previewBlobUrl.value = '';
  const source = selectedShot.value?.mediaBlob || activeFilm.value?.mediaBlob;
  if (source instanceof Blob) previewBlobUrl.value = URL.createObjectURL(source);
}, { immediate: true });
onBeforeUnmount(() => {
  if (previewBlobUrl.value) URL.revokeObjectURL(previewBlobUrl.value);
});

const previewUrl = computed(() => {
  if (selectedShot.value) return previewBlobUrl.value || selectedShot.value.mediaUrl || '';
  return previewBlobUrl.value || activeFilm.value?.mediaUrl || '';
});
const previewBadge = computed(() => {
  if (selectedShot.value) {
    const index = shots.value.findIndex(shot => shot.id === selectedShot.value!.id);
    return index >= 0 ? t('分镜 {index}', { index: index + 1 }) : '';
  }
  return activeFilm.value ? t('成片') : '';
});
const previewCaption = computed(() => {
  if (selectedShot.value) return t('正在看分镜 {index}', { index: selectedShotNumber.value });
  return t('成片');
});
const previewHint = computed(() => {
  if (!activeFilm.value) return t('先添加分镜，再逐段生成。');
  if (selectedShot.value) return t('这一段还没有视频，右边可以生成或上传。');
  return t('分镜视频齐了会自动合并成片。');
});
function playPreview() {
  void previewEl.value?.play().catch(() => { /* 浏览器拦截自动播放时忽略 */ });
}

let autoAssembleTimer: ReturnType<typeof setTimeout> | undefined;
let autoAssembleToken = 0;

// 撤销/重做恢复的是快照。本地成片没能存进媒体存储时，快照里可能没有成片，
// 而分镜组合没变，自动合并不会被触发，预览就停在「成片还没出来」。恢复后补一次合并检查。
function undoRedo(back: boolean) {
  if (busy.value) return;
  history(back);
  void nextTick(() => scheduleAutoAssemble());
}
function scheduleAutoAssemble(filmId?: string) {
  const id = filmId || activeFilm.value?.id;
  if (!id) return;
  if (autoAssembleTimer) clearTimeout(autoAssembleTimer);
  autoAssembleTimer = setTimeout(() => { void maybeAutoAssemble(id); }, 450);
}

// 配乐也决定成片内容：签名里带上有无配乐以及是哪一段配乐，换了配乐或清除配乐后旧成片不会被当成已经合好。
const musicBlobIds = new WeakMap<Blob, number>();
let musicBlobSeq = 0;
function musicSignature() {
  const workshop = workshopOf(active.value);
  if (workshop.musicBlob instanceof Blob) {
    let id = musicBlobIds.get(workshop.musicBlob);
    if (!id) { id = ++musicBlobSeq; musicBlobIds.set(workshop.musicBlob, id); }
    return 'music:' + id + ':' + workshop.musicBlob.size;
  }
  if (workshop.musicUrl) return 'music-url:' + workshop.musicUrl;
  return 'music:none';
}
function assemblySignature(shots: { node: FilmNode }[]) {
  return shots.map(shot => {
    const span = filmShotSpan(shot.node);
    return [shot.node.id, span.start, span.length, shot.node.dialogue || '', workshopOf(active.value).includeSubtitles !== false ? 1 : 0].join(':');
  }).join('|') + '#' + musicSignature();
}
// 配乐上传、生成或清除后，如果分镜视频已经齐了，重新合并，让成片用上新的配乐。
function reassembleAfterMusicChange() {
  const film = activeFilm.value;
  if (!film) return;
  (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
  scheduleAutoAssemble(film.id);
}
async function maybeAutoAssemble(filmId: string) {
  if (busy.value) return;
  const film = nodes.value.find(item => item.id === filmId)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film') return;
  const plan = planFilmAssembly(film, graphNodes(), graphEdges());
  if (!plan.ok) return;
  const signature = assemblySignature(plan.shots);
  if (film.mediaBlob && (film as FilmNode & { assembleSignature?: string }).assembleSignature === signature && film.status === 'success') {
    return;
  }
  await assembleReadyFilm(filmId, signature);
}

async function assembleReadyFilm(id: string, signature?: string) {
  const film = nodes.value.find(item => item.id === id)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film' || busy.value) return;
  const assembly = planFilmAssembly(film, graphNodes(), graphEdges());
  if (!assembly.ok) {
    film.error = assembly.reason;
    return;
  }
  const token = ++autoAssembleToken;
  const controller = new AbortController();
  running.value = controller;
  film.status = 'running';
  film.error = '';
  progress.value = t('正在合并 {count} 段分镜…', { count: assembly.shots.length });
  beginRun(false);
  try {
    const shots = [];
    for (const shot of assembly.shots) {
      shots.push({
        id: shot.node.id,
        number: shot.index,
        duration: shot.duration,
        trimIn: shot.trimIn,
        framing: shot.node.framing?.trim() || '',
        cameraMovement: shot.node.cameraMovement?.trim() || '',
        sceneDescription: shot.node.prompt.trim() || shot.node.title,
        dialogue: shot.node.dialogue?.trim() || '',
        soundNotes: shot.node.soundNotes?.trim() || '',
        videoBlob: await loadBlob(shot.node, controller.signal),
        videoStatus: 'completed' as const,
      });
    }
    const workshop = workshopOf(active.value);
    let musicBlob = workshop.musicBlob instanceof Blob ? workshop.musicBlob : undefined;
    if (!musicBlob && workshop.musicUrl) {
      try { musicBlob = await fetch(workshop.musicUrl, { signal: controller.signal }).then(r => r.blob()); } catch { /* keep assembling without music */ }
    }
    const blob = await assembleWorkflowVideo({
      shots,
      musicBlob: musicBlob || undefined,
      includeSubtitles: workshop.includeSubtitles !== false,
      width: assembly.width,
      height: assembly.height,
      signal: controller.signal,
      onProgress: message => { progress.value = message; },
    });
    if (token !== autoAssembleToken) return;
    film.mediaBlob = blob;
    // 成片已经合好。保存到媒体存储失败（例如存储暂不可用）时仍保留内存里的成片，
    // 并记下签名，否则状态变成失败后会一遍遍重新合并，成片也留不下来。
    try {
      film.mediaUrl = await uploadMedia(blob, `${active.value.id}-${film.id}-film`, account.value.user?.id || null);
      registerStoredBlob(blob, film.mediaUrl);
    } catch {
      if (token !== autoAssembleToken) return;
      film.mediaUrl = undefined;
    }
    (film as FilmNode & { assembleSignature?: string }).assembleSignature = signature || '';
    film.status = 'success';
    const actual = assembly.shots.reduce((sum, shot) => sum + shot.duration, 0);
    const assembledCheck = checkAssembledDuration(actual, film.params.targetSeconds ?? actual);
    if (!assembledCheck.ok) {
      film.error = assembledCheck.message;
      notify(assembledCheck.message);
    } else {
      film.error = '';
    }
  } catch (error) {
    if (!controller.signal.aborted && token === autoAssembleToken) {
      film.status = 'failed';
      film.error = error instanceof Error ? error.message : t('生成失败');
    }
  } finally {
    progress.value = '';
    endRun();
    if (running.value === controller) running.value = null;
  }
}

async function removeTimelineShot(shotId: string) {
  const film = activeFilm.value;
  if (!film || busy.value) return;
  const node = nodes.value.find(item => item.id === shotId)?.data as FilmNode | undefined;
  if (!node || node.kind !== 'video') return;
  const label = node.title || t('分镜');
  const ok = await confirmAction(t('删除分镜'), t('删除「{title}」后无法恢复。', { title: label }), t('删除分镜'));
  if (!ok) return;
  disconnect(film.id, shotId);
  flow.removeNodes([shotId]);
  if (selectedShotId.value === shotId) selectedShotId.value = '';
  film.mediaBlob = undefined;
  film.mediaUrl = undefined;
  (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
  scheduleAutoAssemble(film.id);
}

async function renameShot(shotId: string) {
  const node = nodes.value.find(item => item.id === shotId)?.data as FilmNode | undefined;
  if (!node || node.kind !== 'video' || busy.value) return;
  const nextTitle = await promptAction(t('重命名分镜'), t('仅修改当前项目中的名称。'), node.title || '', t('名称'));
  if (nextTitle) node.title = nextTitle.slice(0, 120);
}

function onTimelineTrim(shotId: string, trimIn: number, trimOut: number) {
  if (busy.value) return;
  const node = nodes.value.find(item => item.id === shotId)?.data as FilmNode | undefined;
  if (!node || node.kind !== 'video') return;
  node.params = { ...node.params, trimIn, trimOut };
  const film = filmFedBy(shotId, graphNodes(), graphEdges());
  if (film) {
    film.mediaBlob = undefined;
    film.mediaUrl = undefined;
    (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
    scheduleAutoAssemble(film.id);
  }
}

function onTimelineDialogue(shotId: string, dialogue: string) {
  const node = nodes.value.find(item => item.id === shotId)?.data as FilmNode | undefined;
  if (!node || node.kind !== 'video') return;
  node.dialogue = dialogue;
  const film = filmFedBy(shotId, graphNodes(), graphEdges());
  if (film) {
    film.mediaBlob = undefined;
    film.mediaUrl = undefined;
    (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
    scheduleAutoAssemble(film.id);
  }
}

function cancelNode() {
  running.value?.abort();
  running.value = null;
  progress.value = '';
  for (const item of nodes.value) {
    const data = item.data as FilmNode;
    if (data.status === 'running') { data.status = 'idle'; data.error = ''; }
  }
}
async function downloadNode(id: string) { const node = nodes.value.find(n => n.id === id)?.data as FilmNode | undefined; if (!node) return; const blob = node.mediaBlob || (node.mediaUrl ? await fetch(node.mediaUrl).then(r => r.blob()) : null); if (blob) downloadBlob(blob, `${node.title || 'media'}.${blob.type.includes('video') ? 'mp4' : 'png'}`); }

const sheetRunningIds = ref<string[]>([]);
const sheetErrors = ref<Record<string, string>>({});
const selectedShotCount = computed(() => nodes.value.filter(item => item.selected && (item.data as FilmNode).kind === 'video').length);

/** 旧项目风格圣经里的角色外观 / 服装文字落到角色库、服装库条目上，并保存。 */
function persistAbsorbedStyleBible() {
  if (!loaded.value || activeLegacy.value) return;
  const style = active.value.workshop?.styleBible;
  if (!style?.appearance?.trim() && !style?.wardrobe?.trim()) return;
  patchWorkshop(workshopOf(active.value));
}
watch(
  [loaded, () => active.value.id, () => active.value.workshop?.styleBible?.appearance, () => active.value.workshop?.styleBible?.wardrobe],
  () => persistAbsorbedStyleBible(),
  { immediate: true },
);

async function generateElementSheets(elementIds: string[]) {
  if (busy.value) return;
  const ids = [...new Set(elementIds)].filter(id => (workshopOf(active.value).elements || []).some(el => el.id === id));
  if (!ids.length) return;
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  try {
    for (const id of ids) {
      if (controller.signal.aborted) break;
      const workshop = workshopOf(active.value);
      const el = (workshop.elements || []).find(item => item.id === id);
      if (!el) continue;
      sheetRunningIds.value = [...sheetRunningIds.value, id];
      sheetErrors.value = { ...sheetErrors.value, [id]: '' };
      scriptNotice.value = t('正在生成「{name}」的设定图…', { name: el.name });
      try {
        let reference: Blob | undefined;
        if (el.referenceBlob) reference = el.referenceBlob;
        else if (el.referenceUrl) {
          try { reference = await fetch(el.referenceUrl, { signal: controller.signal }).then(r => r.blob()); } catch { reference = undefined; }
        }
        const response = await generateImage({
          prompt: elementSheetPrompt(el, workshop, !!reference),
          imageSize: '1K',
          aspectRatio: el.kind === 'scene' ? '16:9' : '3:4',
          referenceImages: reference ? [reference] : undefined,
          signal: controller.signal,
        });
        const outputs = mediaOutputs(await response.json(), 'image');
        if (!outputs.length) throw new Error(t('未生成设定图'));
        const blob = await mediaOutputBlob(outputs[0], controller.signal);
        const referenceUrl = await uploadMedia(blob, `${active.value.id}-${id}-sheet`, account.value.user?.id || null);
        registerStoredBlob(blob, referenceUrl);
        const latest = workshopOf(active.value);
        patchWorkshop({
          ...latest,
          elements: (latest.elements || []).map(item => item.id === id ? { ...item, referenceUrl, referenceBlob: blob } : item),
        });
        scriptNotice.value = t('「{name}」的设定图已生成。', { name: el.name });
      } catch (error) {
        if (controller.signal.aborted) throw error;
        const message = publicServiceError(error instanceof Error ? error.message : t('生成失败'));
        sheetErrors.value = { ...sheetErrors.value, [id]: message };
        notify(message);
      } finally {
        sheetRunningIds.value = sheetRunningIds.value.filter(item => item !== id);
      }
    }
  } catch {
    scriptNotice.value = '';
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
  }
}

function linkElementToShots(elementId: string, scope: 'selected' | 'all') {
  const shots = graphNodes().filter(node => node.kind === 'video');
  if (!shots.length) { notify(t('画布上还没有分镜，先拆分镜或生成分镜清单。')); return; }
  const selected = new Set(nodes.value.filter(item => item.selected).map(item => item.id));
  const targets = scope === 'selected' && shots.some(shot => selected.has(shot.id))
    ? shots.filter(shot => selected.has(shot.id))
    : shots;
  for (const shot of targets) {
    const current = new Set(shot.elementIds || []);
    current.add(elementId);
    shot.elementIds = [...current];
  }
  notify(t('已挂到 {n} 个分镜。', { n: targets.length }));
}

function unlinkElementFromShots(elementId: string) {
  for (const shot of graphNodes().filter(node => node.kind === 'video')) {
    if (shot.elementIds?.includes(elementId)) shot.elementIds = shot.elementIds.filter(id => id !== elementId);
  }
}

function onWorkshopChange(workshop: FilmWorkshop) {
  const before = musicSignature();
  patchWorkshop(workshop);
  // 面板里的「清除配乐」走这里。
  if (musicSignature() !== before) reassembleAfterMusicChange();
}
async function generateWorkshopMusic() {
  if (busy.value) return;
  const workshop = workshopOf(active.value);
  const script = workshop.script?.trim() || '';
  const idea = script || workshop.idea?.trim() || active.value.title;
  if (!idea) { notify(t('先写一点剧情或创意，再生成配乐。')); return; }
  const totalDuration = Math.max(
    15,
    graphNodes().filter(node => node.kind === 'video').reduce((sum, node) => sum + (node.params.duration ?? 4), 0),
  );
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  let musicChanged = false;
  patchWorkshop({ ...workshop, musicStatus: 'pending', musicError: undefined });
  try {
    const response = await generateAudio({
      prompt: '',
      duration: totalDuration,
      signal: controller.signal,
      context: {
        action: 'workflow-music',
        script: script || idea,
        styleBible: workshopStyleForApi(workshop),
        duration: totalDuration,
      },
    });
    const outputs = mediaOutputs(await response.json(), 'music');
    if (!outputs.length) throw new Error(t('未生成音乐'));
    const out = outputs[0];
    const blob = out.base64
      ? base64Blob(out.base64, out.mime || 'audio/mpeg')
      : await fetch(out.url!, { signal: controller.signal }).then(r => r.blob());
    let musicUrl: string | undefined;
    try {
      musicUrl = await uploadMedia(blob, `${active.value.id}-music`, account.value.user?.id || null);
      registerStoredBlob(blob, musicUrl);
    } catch {
      musicUrl = undefined;
    }
    patchWorkshop({ ...workshopOf(active.value), musicBlob: blob, musicUrl, musicStatus: 'completed', musicError: undefined });
    musicChanged = true;
  } catch (error) {
    if (!controller.signal.aborted) {
      patchWorkshop({
        ...workshopOf(active.value),
        musicStatus: 'failed',
        musicError: publicServiceError(error instanceof Error ? error.message : t('生成失败')),
      });
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
    // 生成期间 busy，合并检查会直接返回，所以等结束、busy 解除后再安排。
    if (musicChanged) reassembleAfterMusicChange();
  }
}
async function uploadWorkshopMusic(file: File) {
  // 本地媒体存储不可用时仍保留内存里的配乐，合成成片才能混音。
  let musicUrl: string | undefined;
  try {
    musicUrl = await uploadMedia(file, `${active.value.id}-music`, account.value.user?.id || null);
    registerStoredBlob(file, musicUrl);
  } catch (error) {
    notify(error instanceof Error ? error.message : t('媒体上传失败'));
  }
  patchWorkshop({ ...workshopOf(active.value), musicBlob: file, musicUrl, musicStatus: 'completed', musicError: undefined });
  reassembleAfterMusicChange();
}
async function uploadElementRef(elementId: string, file: File) {
  // 设定图同样：上传失败也先留在浏览器内存，刷新前仍可挂到分镜。
  let referenceUrl: string | undefined;
  try {
    referenceUrl = await uploadMedia(file, `${active.value.id}-${elementId}-ref`, account.value.user?.id || null);
    registerStoredBlob(file, referenceUrl);
  } catch (error) {
    notify(error instanceof Error ? error.message : t('媒体上传失败'));
  }
  const workshop = workshopOf(active.value);
  const elements = (workshop.elements || []).map(el => el.id === elementId ? { ...el, referenceUrl, referenceBlob: file } : el);
  patchWorkshop({ ...workshop, elements });
}
function chooseKeyframe(nodeId: string) {
  keyframeTarget.value = nodeId;
  keyframeInput.value?.click();
}
async function attachKeyframe(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const id = keyframeTarget.value;
  input.value = '';
  keyframeTarget.value = '';
  const node = nodes.value.find(n => n.id === id)?.data as FilmNode | undefined;
  if (!file || !node) return;
  if (!file.type.startsWith('image/')) { notify(t('请选择图片文件。')); return; }
  try {
    node.keyframeBlob = file;
    node.keyframeUrl = await uploadMedia(file, `${active.value.id}-${id}-keyframe`, account.value.user?.id || null);
    registerStoredBlob(file, node.keyframeUrl);
  } catch (error) {
    notify(error instanceof Error ? error.message : t('媒体上传失败'));
  }
}

function ensureFilmNode(preferredId?: string): FilmNode {
  if (preferredId) {
    const hit = nodes.value.find(node => node.id === preferredId)?.data as FilmNode | undefined;
    if (hit?.kind === 'film') return hit;
  }
  const existing = soleFilm() || graphNodes().find(node => node.kind === 'film');
  if (existing) return existing;
  const spot = vacantFilmPosition(nodes.value, undefined, 'film');
  const data = createFilmNode('film', spot.x, spot.y);
  data.title = t('成片');
  flow.addNodes({ id: data.id, type: 'film', position: spot, data });
  return data;
}

function filmShotNumber(shotId: string): number {
  const film = soleFilm()
    || graphNodes().find(node => node.kind === 'film' && graphEdges().some(edge => edge.from === shotId && edge.to === node.id));
  if (!film) {
    const videos = graphNodes().filter(node => node.kind === 'video');
    const index = videos.findIndex(node => node.id === shotId);
    return index >= 0 ? index + 1 : 1;
  }
  const ordered = filmRefs(graphNodes(), graphEdges(), film.id).filter(ref => ref.node.kind === 'video');
  const index = ordered.findIndex(ref => ref.node.id === shotId);
  return index >= 0 ? index + 1 : 1;
}

function shotAspectRatio(node: FilmNode): '16:9' | '9:16' {
  if (node.params.ratio === '16:9' || node.params.ratio === '9:16') return node.params.ratio;
  const film = graphEdges()
    .filter(edge => edge.from === node.id)
    .map(edge => graphNodes().find(item => item.id === edge.to && item.kind === 'film'))
    .find((item): item is FilmNode => !!item);
  return film?.params.ratio === '16:9' ? '16:9' : '9:16';
}

async function mediaOutputBlob(out: { url?: string; base64?: string; mime: string }, signal: AbortSignal): Promise<Blob> {
  if (out.base64) return base64Blob(out.base64, out.mime || 'image/png');
  if (!out.url) throw new Error(t('未生成关键帧图片'));
  return fetch(out.url, { signal }).then(response => response.blob());
}

async function generateWorkshopScript() {
  if (busy.value) return;
  const workshop = workshopOf(active.value);
  const idea = workshop.idea?.trim() || workshop.script?.trim();
  if (!idea) { notify(t('先写一句话创意或剧情。')); return; }
  const film = soleFilm() || graphNodes().find(node => node.kind === 'film');
  const targetLength = film?.params.targetSeconds ?? 30;
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  scriptNotice.value = t('编剧正在创作脚本和风格圣经...');
  try {
    const response = await request('chat/completions', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        action: 'workflow-script',
        idea,
        targetLength,
        elements: workshopElementsForApi(workshop.elements),
      }),
    });
    const json = await response.json();
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error(t('未收到编剧输出'));
    const data = parseWorkshopScript(content);
    // 编剧写出的角色外观、服装落到角色库 / 服装库条目上，不再只放在文本框里。
    patchWorkshop(workshopOf({
      ...active.value,
      workshop: {
        ...workshopOf(active.value),
        script: data.script,
        styleBible: data.styleBible,
      },
    }));
    if (data.title) rename(data.title);
    const beats = storyBeatCoverage(data.script || '');
    scriptNotice.value = beats.ok
      ? t('已生成脚本和风格圣经。可再按脚本生成分镜清单。')
      : (t('已生成脚本和风格圣经。') + ' ' + beats.message);
  } catch (error) {
    if (!controller.signal.aborted) {
      scriptNotice.value = '';
      notify(publicServiceError(error instanceof Error ? error.message : t('生成失败')));
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
  }
}

async function generateWorkshopShotList(filmId?: string) {
  if (busy.value) return;
  const workshop = workshopOf(active.value);
  if (!workshop.script?.trim()) { notify(t('先写好或生成脚本，再拆分镜清单。')); return; }
  const film = ensureFilmNode(typeof filmId === 'string' ? filmId : undefined);
  const alias = film.params.modelId && videoModels.value.some(model => model.id === film.params.modelId) ? film.params.modelId : '';
  const mode = alias ? (status.value.videoModeForModel?.[alias] || videoMode.value) : videoMode.value;
  const bounds = mode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds;
  const targetLength = film.params.targetSeconds ?? 30;
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  scriptNotice.value = t('导演正在规划分镜...');
  try {
    const response = await request('chat/completions', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        action: 'workflow-shots',
        script: workshop.script,
        styleBible: workshopStyleForApi(workshop),
        targetLength,
        elements: workshopElementsForApi(workshop.elements),
      }),
    });
    const json = await response.json();
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error(t('未收到导演输出'));
    const shots = parseWorkshopShotList(content, workshop.elements, bounds);
    const board = shots.map(shot => ({ prompt: shot.prompt, seconds: shot.seconds }));
    const assignment = assignFilmBoard(film.id, graphNodes(), graphEdges(), board);
    const overwrites = assignment.write.some(item => {
      const shot = graphNodes().find(node => node.id === item.id);
      return !!shot?.prompt.trim() && shot.prompt.trim() !== item.prompt;
    });
    if (overwrites) {
      const accepted = await confirmAction(t('按脚本生成分镜清单'), t('会改掉还没有视频的分镜提示词、对白和挂接设定。'), t('继续生成'), false);
      if (!accepted) { scriptNotice.value = ''; return; }
    }
    const ratio = film.params.ratio === '16:9' ? '16:9' : '9:16';
    for (let index = 0; index < assignment.write.length; index += 1) {
      const item = assignment.write[index];
      const meta = shots[index];
      const shot = graphNodes().find(node => node.id === item.id);
      if (!shot || !meta) continue;
      shot.prompt = item.prompt;
      shot.params = { ...shot.params, duration: item.seconds, ratio };
      shot.framing = meta.framing;
      shot.cameraMovement = meta.cameraMovement;
      shot.dialogue = meta.dialogue || undefined;
      shot.soundNotes = meta.soundNotes || undefined;
      shot.elementIds = meta.elementIds.length ? [...meta.elementIds] : undefined;
      shot.status = 'idle';
      shot.error = '';
    }
    let anchor = graphEdges()
      .filter(edge => edge.to === film.id)
      .map(edge => graphNodes().find(node => node.id === edge.from))
      .filter((node): node is FilmNode => node?.kind === 'video')
      .at(-1);
    for (let index = 0; index < assignment.add.length; index += 1) {
      const item = assignment.add[index];
      const meta = shots[assignment.write.length + index];
      const place = anchor
        ? nextFilmShotAnchor(anchor, 'video')
        : { x: film.x - 368, y: film.y };
      const spot = vacantFilmPosition(nodes.value, place, 'video');
      const data = createFilmNode('video', spot.x, spot.y);
      data.title = t('分镜 {index}', { index: nodes.value.filter(node => (node.data as FilmNode).kind === 'video').length + 1 });
      data.prompt = item.prompt;
      data.params = { ...data.params, duration: item.seconds, ratio };
      if (meta) {
        data.framing = meta.framing;
        data.cameraMovement = meta.cameraMovement;
        if (meta.dialogue) data.dialogue = meta.dialogue;
        if (meta.soundNotes) data.soundNotes = meta.soundNotes;
        if (meta.elementIds.length) data.elementIds = [...meta.elementIds];
      }
      flow.addNodes({ id: data.id, type: 'video', position: spot, data });
      addEdges({ id: newFilmEdgeId(), source: data.id, target: film.id });
      anchor = data;
    }
    if (assignment.clear.length) flow.removeNodes(assignment.clear);
    const durationCheck = checkShotDurationSum(shots.map(shot => ({ params: { duration: shot.seconds } })), targetLength);
    const beatCheck = storyBeatCoverage(shots.map(shot => shot.prompt).join('\n'));
    scriptNotice.value = [
      t('已写入 {count} 个分镜（含对白、音效、景别、运镜和角色关联）。', { count: shots.length }),
      durationCheck.message,
      beatCheck.ok ? '' : beatCheck.message,
    ].filter(Boolean).join(' ');
    if (!durationCheck.ok) notify(durationCheck.message);
  } catch (error) {
    if (!controller.signal.aborted) {
      scriptNotice.value = '';
      notify(publicServiceError(error instanceof Error ? error.message : t('生成失败')));
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
  }
}

async function applyShotKeyframe(node: FilmNode, signal: AbortSignal) {
  const workshop = workshopOf(active.value);
  const number = filmShotNumber(node.id);
  node.keyframeStatus = 'pending';
  node.keyframeError = undefined;
  const response = await generateImage({
    prompt: '',
    context: {
      action: 'workflow-keyframe',
      shot: workshopShotPayload(node, number),
      styleBible: workshopStyleForApi(workshop),
      elements: workshopElementsForApi(workshop.elements),
    },
    imageSize: '1K',
    aspectRatio: shotAspectRatio(node),
    signal,
  });
  const outputs = mediaOutputs(await response.json(), 'image');
  if (!outputs.length) throw new Error(t('未生成关键帧图片'));
  const blob = await mediaOutputBlob(outputs[0], signal);
  // 图片已经生成。先放进节点，保存到媒体存储失败（例如存储暂不可用）时关键帧仍能显示并用于参考拼图。
  node.keyframeBlob = blob;
  node.keyframeUrl = undefined;
  try {
    const keyframeUrl = await uploadMedia(blob, `${active.value.id}-${node.id}-keyframe`, account.value.user?.id || null);
    registerStoredBlob(blob, keyframeUrl);
    node.keyframeUrl = keyframeUrl;
  } catch { /* 保留内存里的关键帧 */ }
  node.keyframeStatus = 'completed';
  node.keyframeError = undefined;
}

async function generateShotKeyframe(nodeId: string) {
  if (busy.value) return;
  const node = nodes.value.find(item => item.id === nodeId)?.data as FilmNode | undefined;
  if (!node || node.kind !== 'video') return;
  if (!node.prompt.trim() && !node.dialogue?.trim()) {
    notify(t('先填写分镜提示词或对白，再生成关键帧。'));
    return;
  }
  const controller = new AbortController();
  running.value = controller;
  keyframeRunningIds.value = [...keyframeRunningIds.value, nodeId];
  beginRun();
  try {
    await applyShotKeyframe(node, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) {
      node.keyframeStatus = 'failed';
      node.keyframeError = publicServiceError(error instanceof Error ? error.message : t('生成失败'));
      notify(node.keyframeError);
    }
  } finally {
    keyframeRunningIds.value = keyframeRunningIds.value.filter(id => id !== nodeId);
    endRun();
    if (running.value === controller) running.value = null;
  }
}

async function generateWorkshopKeyframes(scope: 'missing' | 'failed' = 'missing') {
  if (busy.value) return;
  const shots = graphNodes().filter(node => node.kind === 'video').filter(node => {
    if (scope === 'failed') return node.keyframeStatus === 'failed';
    return !node.keyframeUrl && !node.keyframeBlob;
  });
  if (!shots.length) {
    notify(scope === 'failed' ? t('没有失败的关键帧。') : t('没有缺失的关键帧。'));
    return;
  }
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  scriptNotice.value = t('正在生成关键帧…');
  let done = 0;
  try {
    for (const shot of shots) {
      if (controller.signal.aborted) break;
      keyframeRunningIds.value = [...keyframeRunningIds.value, shot.id];
      scriptNotice.value = t('生成关键帧 {index}/{total}…', { index: done + 1, total: shots.length });
      try {
        await applyShotKeyframe(shot, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) throw error;
        shot.keyframeStatus = 'failed';
        shot.keyframeError = publicServiceError(error instanceof Error ? error.message : t('生成失败'));
      } finally {
        keyframeRunningIds.value = keyframeRunningIds.value.filter(id => id !== shot.id);
      }
      done += 1;
    }
    const failed = shots.filter(shot => shot.keyframeStatus === 'failed').length;
    scriptNotice.value = failed
      ? t('关键帧完成：成功 {ok}，失败 {failed}。失败的可单独重试。', { ok: shots.length - failed, failed })
      : t('已生成 {count} 张关键帧，会作为各分镜的视频参考图。', { count: shots.length });
  } catch (error) {
    if (!controller.signal.aborted) {
      scriptNotice.value = '';
      notify(publicServiceError(error instanceof Error ? error.message : t('生成失败')));
    }
  } finally {
    keyframeRunningIds.value = [];
    endRun();
    if (running.value === controller) running.value = null;
  }
}

async function retryFailedShots(filmId: string) {
  if (busy.value) return;
  const film = nodes.value.find(item => item.id === filmId)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film') return;
  const failed = filmRefs(graphNodes(), graphEdges(), film.id)
    .filter(ref => ref.node.kind === 'video' && ref.node.status === 'failed')
    .map(ref => ref.node);
  if (!failed.length) { notify(t('没有失败的分镜。')); return; }
  const controller = new AbortController();
  running.value = controller;
  beginRun();
  batchHint.value = t('正在重试失败分镜…');
  try {
    for (const shot of failed) {
      if (controller.signal.aborted) break;
      const live = nodes.value.find(item => item.id === shot.id)?.data as FilmNode | undefined;
      if (!live) continue;
      if (!(await confirmLibraryGate(live))) continue;
      const { extendFrom, forcePreviousFrame } = await resolveShotExtend(live);
      live.status = 'running';
      live.error = '';
      try {
        await executeNode(live, controller.signal, extendFrom, forcePreviousFrame);
        await inspectGeneratedShot(live, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) break;
        live.status = 'failed';
        live.error = error instanceof Error ? error.message : t('生成失败');
      }
    }
  } finally {
    endRun();
    if (running.value === controller) running.value = null;
    scheduleAutoAssemble(filmId);
    batchHint.value = t('失败分镜重试已结束。');
  }
}

function toggleFilmSubtitles(enabled: boolean) {
  patchWorkshop({ ...workshopOf(active.value), includeSubtitles: enabled });
  const film = activeFilm.value;
  if (film) {
    film.mediaBlob = undefined;
    film.mediaUrl = undefined;
    (film as FilmNode & { assembleSignature?: string }).assembleSignature = '';
    scheduleAutoAssemble(film.id);
  }
}

function exportFilmSRT(filmId: string) {
  const film = nodes.value.find(item => item.id === filmId)?.data as FilmNode | undefined;
  if (!film || film.kind !== 'film') return;
  const shots = filmRefs(graphNodes(), graphEdges(), film.id)
    .filter(ref => ref.node.kind === 'video')
    .map((ref, index) => {
      const hasMedia = !!(ref.node.mediaUrl || ref.node.mediaBlob);
      const span = filmShotSpan(ref.node);
      return {
        id: ref.node.id,
        number: index + 1,
        duration: hasMedia ? span.length : (ref.node.params.duration ?? 4),
        framing: ref.node.framing || '',
        cameraMovement: ref.node.cameraMovement || '',
        sceneDescription: ref.node.prompt || ref.node.title,
        dialogue: ref.node.dialogue || '',
      };
    });
  if (!shots.some(shot => shot.dialogue?.trim())) {
    notify(t('还没有对白可导出。先在分镜里填写对白 / 旁白。'));
    return;
  }
  exportWorkflowSRT(shots, active.value.title || t('短片工坊'));
}


watch(
  () => {
    const film = activeFilm.value;
    if (!film || busy.value) return '';
    const plan = planFilmAssembly(film, graphNodes(), graphEdges());
    if (!plan.ok) return '';
    return plan.shots.map(shot => {
      const span = filmShotSpan(shot.node);
      return [shot.node.id, !!(shot.node.mediaUrl || shot.node.mediaBlob), span.start, span.length, shot.node.dialogue || ''].join(':');
    }).join('|') + '|' + (workshopOf(active.value).includeSubtitles !== false ? '1' : '0');
  },
  (signature, previous) => {
    if (!signature || signature === previous) return;
    scheduleAutoAssemble();
  },
);

onBeforeUnmount(() => { running.value?.abort(); });
</script>

