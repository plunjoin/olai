<template>
  <div class="workflow-container" :class="{ 'workflow-editor-page': current }">
    <div class="workflow-header">
      <template v-if="current">
        <button type="button" class="workflow-back" :disabled="loading" @click="backToList"><ChevronLeft :size="20" />{{ t('返回列表') }}</button>
        <h2>{{ current.title }}</h2>
        <div class="wf-project-meta">
          <p class="workflow-stage">{{ projectKind(current) }}</p>
          <span role="status">{{ saveState === 'saving' ? t('保存中…') : saveState === 'failed' ? t('保存失败') : t('已自动保存') }}</span>
          <button v-if="saveState === 'failed'" type="button" class="wf-small-button" @click="retrySave">{{ t('重试保存') }}</button>
        </div>
      </template>
      <template v-else>
        <h2>{{ t('短片工坊') }}</h2>
        <p class="workflow-subtitle">{{ t('把人物、场景和灵感，拖进你的故事') }}</p>
        <button type="button" class="workflow-back" @click="emit('exit')"><ChevronLeft :size="20" />{{ t('返回工作台') }}</button>
      </template>
    </div>

    <div v-if="!current" class="workflow-projects">
      <form class="wf-create-project" @submit.prevent="createProject">
        <div class="wf-create-icon"><Film :size="28" /></div>
        <h3>{{ t('开始一个新故事') }}</h3>
        <p>{{ t('写下一句话作为短片名称，打开一块空白画布，自己连图片、视频和文本。') }}</p>
        <label for="workflow-idea">{{ t('短片名称') }}</label>
        <textarea id="workflow-idea" v-model="newIdea" rows="2" required :placeholder="t('例如：雨后老街的换装短片')" />
        <div class="wf-create-footer">
          <button type="submit" class="workflow-action-primary" :disabled="!newIdea.trim()"><Plus :size="17" />{{ t('创建短片') }}</button>
        </div>
      </form>

      <div v-if="projects.length" class="workflow-project-list">
        <h3>{{ t('我的短片') }}</h3>
        <div v-for="project in projects" :key="project.id" class="workflow-project-card">
          <div class="workflow-project-info">
            <h4>{{ project.title }}</h4>
            <p>{{ projectKind(project) }}</p>
            <span class="workflow-project-time">{{ new Date(project.updatedAt).toLocaleString(intlLocale()) }}</span>
          </div>
          <div class="workflow-project-actions">
            <button type="button" @click="openProject(project)">{{ t('继续') }}</button>
            <button type="button" :aria-label="t('删除项目：{title}', { title: project.title })" @click="deleteProject(project)"><Trash2 :size="16" /></button>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="loading" class="workflow-loading">
      <div class="workflow-loading-spinner" />
      <p>{{ loadingMessage }}</p>
      <button type="button" class="workflow-cancel" @click="cancel">{{ t('取消') }}</button>
    </div>

    <FilmCanvas v-else-if="isFilmCanvas(current)" :project="current" :video-mode="videoMode" @change="saveBoard" />

    <div v-else-if="legacy" class="workflow-content">
      <WorkflowBoard :key="legacy.id" :project="legacy" @change="saveBoard" />

      <div v-if="legacy.stage === 'init'" class="workflow-stage-init">
        <h3>{{ t('创意') }}</h3>
        <p>{{ legacy.idea }}</p>
        <p>{{ t('目标时长：{seconds} 秒', { seconds: legacy.targetLength ?? '' }) }}</p>
        <button type="button" class="workflow-action-primary" @click="generateScript">{{ t('开始创作 - 生成脚本') }}</button>
      </div>

      <div v-else-if="legacy.stage === 'script' && legacy.script && legacy.styleBible" class="workflow-stage-script">
        <h3>{{ t('脚本') }}</h3>
        <div class="workflow-script-content"><p>{{ legacy.script }}</p></div>
        <h3>{{ t('风格圣经') }}</h3>
        <div class="workflow-style-bible">
          <div><strong>{{ t('角色外观：') }}</strong>{{ legacy.styleBible.appearance }}</div>
          <div><strong>{{ t('服装：') }}</strong>{{ legacy.styleBible.wardrobe }}</div>
          <div><strong>{{ t('美术风格：') }}</strong>{{ legacy.styleBible.artStyle }}</div>
          <div><strong>{{ t('色调：') }}</strong>{{ legacy.styleBible.palette }}</div>
        </div>
        <button type="button" class="workflow-action-primary" @click="generateShotList">{{ t('下一步 - 生成分镜') }}</button>
      </div>

      <WorkflowStages
        v-else
        :current="legacy"
        :pending="pending"
        :video-mode="videoMode"
        :account="account"
        :continuous-generations="continuousGenerations"
        :completed-video-shots="completedVideoShots"
        :can-generate-keyframes="canGenerateKeyframes"
        @generate-keyframes="generateKeyframes"
        @generate-videos="generateVideos"
        @generate-music-track="generateMusicTrack"
        @assemble-final="assembleFinal"
        @export-s-r-t="exportSRT"
        @play-shot="playShot"
        @play-music="playMusic"
        @play-final="playFinal"
        @download-final="downloadFinal"
        @toggle-continuous="toggleContinuous"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ChevronLeft, Film, Plus, Trash2 } from 'lucide-vue-next';
import WorkflowBoard from './WorkflowBoard.vue';
import WorkflowStages from './WorkflowStages.vue';
import FilmCanvas from './FilmCanvas.vue';
import { base64Blob, generateAudio, generateImage, generateVideo, mediaOutputs, publicServiceError, request, safeMediaURL, videoContent } from '../lib/api';
import { getAll, put, remove } from '../lib/storage';
import { calculateTotalDuration, countPendingGenerations, parseRetryAfter, planContinuousShots, validateShotList, type Shot, type VideoWorkflowProject, type WorkflowStage } from '../lib/videoWorkflow';
import { createFilmProject, isFilmCanvas, settleFilmProject, type FilmCanvasProject } from '../lib/filmCanvas';
import { OMNI_MAX_EXTEND_DURATION } from '../lib/video';
import { assembleWorkflowVideo, exportWorkflowSRT } from '../lib/workflowAssemble';
import { intlLocale, t } from '../lib/i18n';
import { account, status } from '../composables/studio';
import { notify, downloadBlob } from '../composables/ui';
import { confirmAction } from '../composables/dialog';
import { play } from '../composables/player';

const emit = defineEmits<{ exit: [] }>();
const STAGE_LABELS: Record<WorkflowStage, string> = {
  init: t('创意输入'), script: t('编剧'), shotlist: t('分镜'), keyframes: t('关键帧'),
  videos: t('视频生成'), music: t('配乐'), assembly: t('合成'), complete: t('完成'),
};
type StudioProject = VideoWorkflowProject | FilmCanvasProject;
const projects = ref<StudioProject[]>([]);
const current = ref<StudioProject | null>(null);
const loading = ref(false);
const loadingMessage = ref('');
const newIdea = ref('');
const saveState = ref<'saved' | 'saving' | 'failed'>('saved');
const videoMode = computed(() => status.value.videoMode === 'task' ? 'task' : 'chat');
function legacyProject(project: StudioProject | null): VideoWorkflowProject | null {
  return project && !isFilmCanvas(project) ? project : null;
}
function projectKind(project: StudioProject | null): string {
  if (!project) return '';
  return isFilmCanvas(project) ? t('画布') : STAGE_LABELS[project.stage];
}
const legacy = computed(() => legacyProject(current.value));
const pending = computed(() => countPendingGenerations(legacyProject(current.value)?.shots || []));
const continuousGenerations = computed(() => {
  const project = legacyProject(current.value);
  if (!project?.shots || !project.useContinuousShot || videoMode.value !== 'task') return 0;
  const shotsToGenerate = project.shots.filter(shot => !shot.videoStatus || shot.videoStatus === 'failed');
  if (!shotsToGenerate.length) return 0;
  return planContinuousShots(shotsToGenerate, OMNI_MAX_EXTEND_DURATION).totalGenerations;
});
const completedVideoShots = computed(() => (legacyProject(current.value)?.shots || []).filter(shot => shot.videoBlob && shot.videoStatus === 'completed'));
const canGenerateKeyframes = computed(() => Boolean(legacyProject(current.value)?.shots?.length) && !legacyProject(current.value)!.shots!.some(shot => !shot.sceneDescription.trim()));
let abortController: AbortController | null = null;
let saveVersion = 0;
const mediaUrls: string[] = [];

function restoreURL(blob: Blob | undefined, fallback: string | undefined) {
  if (!blob) return fallback;
  const url = URL.createObjectURL(blob);
  mediaUrls.push(url);
  return url;
}
function releaseMedia() {
  mediaUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
}
function hydrateProject(project: VideoWorkflowProject): VideoWorkflowProject {
  return {
    ...project,
    shots: project.shots?.map(shot => ({
      ...shot,
      keyframeUrl: restoreURL(shot.keyframeBlob, shot.keyframeUrl),
      videoUrl: restoreURL(shot.videoBlob, shot.videoUrl),
      keyframeStatus: shot.keyframeStatus === 'pending' ? 'failed' : shot.keyframeStatus,
      keyframeError: shot.keyframeStatus === 'pending' ? t('上次生成被中断，请重新生成。') : shot.keyframeError,
      videoStatus: shot.videoStatus === 'pending' ? 'failed' : shot.videoStatus,
      videoError: shot.videoStatus === 'pending' ? t('上次生成被中断，请重新生成。') : shot.videoError,
    })),
    musicUrl: restoreURL(project.musicBlob, project.musicUrl),
    finalVideoUrl: restoreURL(project.finalVideoBlob, project.finalVideoUrl),
  };
}

async function saveProject(project: StudioProject): Promise<StudioProject> {
  const updated = { ...project, updatedAt: Date.now() };
  const version = ++saveVersion;
  saveState.value = 'saving';
  current.value = updated;
  projects.value = projects.value.some(item => item.id === updated.id)
    ? projects.value.map(item => item.id === updated.id ? updated : item)
    : [...projects.value, updated];
  try {
    await put('workflows', updated);
    if (version === saveVersion) saveState.value = 'saved';
    return updated;
  } catch (error) {
    if (version === saveVersion) saveState.value = 'failed';
    notify(t('项目保存失败，请点击重试保存。'));
    throw error;
  }
}
function saveBoard(project: StudioProject) {
  if (!current.value) return;
  void saveProject(project).catch(() => {});
}
function retrySave() {
  if (current.value) void saveProject(current.value).catch(() => {});
}
function createProject() {
  const idea = newIdea.value.trim();
  if (!idea) return;
  const project = createFilmProject(idea);
  newIdea.value = '';
  void saveProject(project).catch(() => {});
}
async function openProject(project: StudioProject) {
  current.value = isFilmCanvas(project) ? settleFilmProject(project) : project;
  saveState.value = 'saved';
}
function backToList() {
  if (loading.value) return;
  current.value = null;
}
async function deleteProject(project: StudioProject) {
  if (!await confirmAction(t('删除短片项目'), t('项目“{title}”和其中的镜头素材会一起删除。', { title: project.title }), t('删除'), true)) return;
  try {
    await remove('workflows', project.id);
    projects.value = projects.value.filter(item => item.id !== project.id);
    if (current.value?.id === project.id) current.value = null;
  } catch { notify(t('删除项目失败，请重试。')); }
}

function outputBlob(output: { url?: string; base64?: string; mime: string }): Promise<{ blob: Blob; url: string }> {
  return (async () => {
    let blob: Blob;
    let url: string;
    if (output.base64) {
      blob = base64Blob(output.base64, output.mime);
      url = URL.createObjectURL(blob);
    } else if (output.url) {
      url = safeMediaURL(output.url);
      blob = await (await fetch(url)).blob();
    } else {
      throw new Error(t('媒体数据格式无效'));
    }
    mediaUrls.push(url);
    return { blob, url };
  })();
}
function beginLoading(message: string) {
  loading.value = true;
  loadingMessage.value = message;
  abortController = new AbortController();
}
function endLoading() {
  loading.value = false;
  loadingMessage.value = '';
  abortController = null;
}
function cancel() {
  abortController?.abort();
  abortController = null;
  loading.value = false;
  loadingMessage.value = '';
}

async function generateScript() {
  const project = legacyProject(current.value);
  if (!project) return;
  beginLoading(t('编剧正在创作脚本和风格圣经...'));
  try {
    const response = await request('chat/completions', {
      method: 'POST', signal: abortController!.signal,
      body: JSON.stringify({ action: 'workflow-script', idea: project.idea, targetLength: project.targetLength || 30, elements: project.elements || [] }),
    });
    const json = await response.json();
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error(t('未收到编剧输出'));
    let data: any;
    try {
      const match = String(content).match(/\{[\s\S]*\}/);
      if (!match) throw new Error();
      data = JSON.parse(match[0]);
    } catch { throw new Error(t('编剧输出的 JSON 格式无效')); }
    if (!data.script || !data.styleBible) throw new Error(t('脚本或风格圣经缺失'));
    await saveProject({ ...project, stage: 'script', script: data.script, title: data.title || project.title, styleBible: data.styleBible });
  } catch (error: any) {
    if (error.name !== 'AbortError') notify(publicServiceError(error.message));
  } finally { endLoading(); }
}

async function generateShotList() {
  const project = legacyProject(current.value);
  if (!project?.script || !project.styleBible) return;
  beginLoading(t('导演正在规划分镜...'));
  try {
    const response = await request('chat/completions', {
      method: 'POST', signal: abortController!.signal,
      body: JSON.stringify({ action: 'workflow-shots', script: project.script, styleBible: project.styleBible, targetLength: project.targetLength || 30, elements: project.elements || [] }),
    });
    const json = await response.json();
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error(t('未收到导演输出'));
    let data: any;
    try {
      const match = String(content).match(/\[[\s\S]*\]/);
      if (!match) throw new Error();
      data = JSON.parse(match[0]);
    } catch { throw new Error(t('导演输出的 JSON 格式无效')); }
    const shots = validateShotList(data, project.elements || []);
    await saveProject({ ...project, stage: 'shotlist', shots });
  } catch (error: any) {
    if (error.name !== 'AbortError') notify(publicServiceError(error.message));
  } finally { endLoading(); }
}

async function generateKeyframes(regenerateShotId?: string) {
  const project = legacyProject(current.value);
  if (!project?.shots || !project.styleBible) return;
  const targets = regenerateShotId
    ? project.shots.filter(shot => shot.id === regenerateShotId)
    : project.shots.filter(shot => !shot.keyframeStatus || shot.keyframeStatus === 'failed');
  if (!targets.length) { await saveProject({ ...project, stage: 'keyframes' }); return; }
  beginLoading(t('正在准备关键帧...'));
  const updatedShots = project.shots.map(shot => ({ ...shot }));
  try {
    for (const target of targets) {
      if (abortController?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const index = updatedShots.findIndex(shot => shot.id === target.id);
      if (index < 0) continue;
      loadingMessage.value = t('生成关键帧 {index}/{total}...', { index: updatedShots[index].number, total: updatedShots.length });
      updatedShots[index] = { ...updatedShots[index], keyframeStatus: 'pending', keyframeError: undefined };
      await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
      try {
        const response = await generateImage({
          prompt: '', context: { action: 'workflow-keyframe', shot: updatedShots[index], styleBible: project.styleBible, elements: project.elements || [] },
          imageSize: '1K', aspectRatio: '16:9', signal: abortController!.signal,
        });
        const json = await response.json();
        const outputs = mediaOutputs(json, 'image');
        if (!outputs.length) throw new Error(t('未生成关键帧图片'));
        const { blob, url } = await outputBlob(outputs[0]);
        updatedShots[index] = { ...updatedShots[index], keyframeBlob: blob, keyframeUrl: url, keyframeStatus: 'completed', keyframeError: undefined };
      } catch (error: any) {
        if (error.name === 'AbortError') throw error;
        updatedShots[index] = { ...updatedShots[index], keyframeStatus: 'failed', keyframeError: publicServiceError(error.message) };
      }
      await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
    }
    if (!regenerateShotId && updatedShots.every(shot => shot.keyframeStatus === 'completed')) {
      await saveProject({ ...project, stage: 'keyframes', shots: updatedShots });
    }
  } catch (error: any) {
    if (error.name !== 'AbortError') notify(publicServiceError(error.message));
  } finally { endLoading(); }
}

async function pollVideo(id: string) {
  for (let attempt = 0; attempt < 120; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    if (abortController?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const response = await request(`videos/${encodeURIComponent(id)}`, { signal: abortController?.signal });
    const task = await response.json();
    if (task.status === 'completed') return videoContent(id, abortController?.signal);
    if (task.status === 'failed' || task.status === 'cancelled') throw new Error(task.error?.message || t('视频生成失败'));
  }
  throw new Error(t('视频生成超时'));
}

async function generateOneVideo(shot: Shot, project: VideoWorkflowProject, extendFrom?: string): Promise<{ shot: Shot; remoteId?: string }> {
  const hasKeyframe = videoMode.value === 'task' && Boolean(shot.keyframeBlob) && !extendFrom;
  const response = await generateVideo({
    prompt: '', context: { action: 'workflow-video', shot, styleBible: project.styleBible, hasKeyframe, elements: project.elements || [] },
    options: extendFrom ? { aspect_ratio: '16:9', resolution: '720p' } : { aspect_ratio: '16:9', seconds: Math.min(Math.max(shot.duration, 1), 8), resolution: '720p' },
    signal: abortController?.signal,
    inputImage: hasKeyframe ? shot.keyframeBlob : undefined,
    extendFrom,
  });
  if (videoMode.value === 'task' || extendFrom) {
    const json = await response.json();
    if (!json.id) throw new Error(t('未返回视频任务 ID'));
    const blob = await pollVideo(json.id);
    const url = URL.createObjectURL(blob);
    mediaUrls.push(url);
    return { shot: { ...shot, videoBlob: blob, videoUrl: url, videoStatus: 'completed', videoError: undefined, videoRemoteId: json.id }, remoteId: json.id };
  }
  const json = await response.json();
  const outputs = mediaOutputs(json, 'video');
  if (!outputs.length) throw new Error(t('未生成视频'));
  const { blob, url } = await outputBlob(outputs[0]);
  return { shot: { ...shot, videoBlob: blob, videoUrl: url, videoStatus: 'completed', videoError: undefined } };
}

async function generateVideos(regenerateShotId?: string) {
  const project = legacyProject(current.value);
  if (!project?.shots || !project.styleBible) return;
  const targets = regenerateShotId
    ? project.shots.filter(shot => shot.id === regenerateShotId)
    : project.shots.filter(shot => !shot.videoStatus || shot.videoStatus === 'failed');
  if (!targets.length) { await saveProject({ ...project, stage: 'videos' }); return; }
  beginLoading(t('正在准备镜头视频...'));
  const updatedShots = project.shots.map(shot => ({ ...shot }));
  try {
    if (project.useContinuousShot && videoMode.value === 'task' && !regenerateShotId) {
      const { segments } = planContinuousShots(targets, OMNI_MAX_EXTEND_DURATION);
      for (const segment of segments) {
        let extendFrom: string | undefined;
        for (const target of segment) {
          if (abortController?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const index = updatedShots.findIndex(shot => shot.id === target.id);
          if (index < 0) continue;
          loadingMessage.value = t('连续长镜头：生成镜头 {index}/{total}...', { index: updatedShots[index].number, total: updatedShots.length });
          updatedShots[index] = { ...updatedShots[index], videoStatus: 'pending', videoError: undefined };
          await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
          try {
            const result = await generateOneVideo(updatedShots[index], project, extendFrom);
            updatedShots[index] = result.shot;
            extendFrom = result.remoteId;
          } catch (error: any) {
            if (error.name === 'AbortError') throw error;
            updatedShots[index] = { ...updatedShots[index], videoStatus: 'failed', videoError: retryMessage(error) };
          }
          await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
        }
      }
    } else {
      for (const target of targets) {
        if (abortController?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const index = updatedShots.findIndex(shot => shot.id === target.id);
        if (index < 0) continue;
        loadingMessage.value = t('生成视频 {index}/{total}...', { index: updatedShots[index].number, total: updatedShots.length });
        updatedShots[index] = { ...updatedShots[index], videoStatus: 'pending', videoError: undefined };
        await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
        try {
          updatedShots[index] = (await generateOneVideo(updatedShots[index], project)).shot;
        } catch (error: any) {
          if (error.name === 'AbortError') throw error;
          updatedShots[index] = { ...updatedShots[index], videoStatus: 'failed', videoError: retryMessage(error) };
        }
        await saveProject({ ...project, shots: updatedShots.map(shot => ({ ...shot })) });
      }
    }
    if (!regenerateShotId && updatedShots.every(shot => shot.videoStatus === 'completed')) {
      await saveProject({ ...project, stage: 'videos', shots: updatedShots });
    }
  } catch (error: any) {
    if (error.name !== 'AbortError') notify(publicServiceError(error.message));
  } finally { endLoading(); }
}
function retryMessage(error: any) {
  if (error?.status === 429) {
    const seconds = parseRetryAfter(error.headers?.get?.('Retry-After'));
    return t('视频生成额度已用完。{message}', { message: seconds ? t('请等待 {seconds} 秒后重试', { seconds }) : t('已达到每日额度上限，请明天再试') });
  }
  return publicServiceError(error?.message || '视频生成失败');
}

async function generateMusicTrack() {
  const project = legacyProject(current.value);
  if (!project?.script || !project.styleBible || !project.shots) return;
  beginLoading(t('作曲中...'));
  try {
    const totalDuration = calculateTotalDuration(project.shots);
    const response = await generateAudio({
      prompt: '', duration: totalDuration,
      context: { action: 'workflow-music', script: project.script, styleBible: project.styleBible, duration: totalDuration },
      signal: abortController!.signal,
    });
    const json = await response.json();
    const outputs = mediaOutputs(json, 'music');
    if (!outputs.length) throw new Error(t('未生成音乐'));
    const { blob, url } = await outputBlob(outputs[0]);
    await saveProject({ ...project, stage: 'music', musicBlob: blob, musicUrl: url, musicStatus: 'completed', musicError: undefined });
  } catch (error: any) {
    if (error.name !== 'AbortError') {
      const message = publicServiceError(error.message);
      await saveProject({ ...project, musicStatus: 'failed', musicError: message }).catch(() => {});
      notify(message);
    }
  } finally { endLoading(); }
}

async function assembleFinal(includeSubtitles: boolean) {
  const project = legacyProject(current.value);
  if (!project?.shots) return;
  if (!completedVideoShots.value.length) { notify(t('没有可用的视频镜头')); return; }
  beginLoading(t('准备合成...'));
  try {
    const blob = await assembleWorkflowVideo({
      shots: project.shots, musicBlob: project.musicBlob, includeSubtitles,
      onProgress: message => { loadingMessage.value = message; },
      signal: abortController!.signal,
    });
    const url = URL.createObjectURL(blob);
    mediaUrls.push(url);
    await saveProject({ ...project, stage: 'complete', finalVideoBlob: blob, finalVideoUrl: url, finalVideoStatus: 'completed', finalVideoError: undefined });
  } catch (error: any) {
    if (error.name !== 'AbortError') {
      await saveProject({ ...project, finalVideoStatus: 'failed', finalVideoError: publicServiceError(error.message) }).catch(() => {});
      notify(publicServiceError(error.message));
    }
  } finally { endLoading(); }
}

function toggleContinuous(event: Event) {
  const project = legacyProject(current.value);
  if (!project) return;
  saveBoard({ ...project, useContinuousShot: (event.target as HTMLInputElement).checked });
}
function playShot(shot: Shot) {
  const project = legacyProject(current.value);
  if (!shot.videoUrl || !project) return;
  play({ id: `wf-${project.id}-${shot.id}`, kind: 'video', src: shot.videoUrl, title: t('镜头 {number} · {title}', { number: shot.number, title: project.title }) });
}
function playMusic() {
  const project = legacyProject(current.value);
  if (!project?.musicUrl) return;
  play({ id: `wf-music-${project.id}`, kind: 'audio', src: project.musicUrl, title: t('背景音乐 · {title}', { title: project.title }) });
}
function playFinal() {
  const project = legacyProject(current.value);
  if (!project?.finalVideoUrl) return;
  play({ id: `wf-final-${project.id}`, kind: 'video', src: project.finalVideoUrl, title: t('成片 · {title}', { title: project.title }) });
}
function downloadFinal() {
  const project = legacyProject(current.value);
  if (!project?.finalVideoBlob) return;
  const extension = project.finalVideoBlob.type.includes('mp4') ? 'mp4' : 'webm';
  downloadBlob(project.finalVideoBlob, `${project.title}.${extension}`);
}
function exportSRT() {
  const project = legacyProject(current.value);
  if (project?.shots) exportWorkflowSRT(project.shots, project.title);
}

onMounted(async () => {
  try {
    const records = await getAll<StudioProject>('workflows');
    projects.value = (records || []).filter(Boolean).map(project => isFilmCanvas(project) ? settleFilmProject(project) : hydrateProject(project));
  } catch { notify(t('短片项目读取失败，请刷新页面重试。')); }
});
onBeforeUnmount(() => {
  abortController?.abort();
  releaseMedia();
});
</script>
