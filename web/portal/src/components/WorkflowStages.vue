<template>
  <div v-if="current.stage === 'shotlist' && current.shots" class="workflow-stage-shotlist">
    <h3>{{ t('准备生成画面') }}</h3>
    <p>
      {{ t('共 {count} 个镜头，总时长 {duration} 秒', { count: current.shots.length, duration: calculateTotalDuration(current.shots) }) }}
      <span v-if="videoMode === 'task'" class="workflow-note-inline">{{ t('（连续镜头每段固定 {seconds} 秒）', { seconds: OMNI_SEGMENT_DURATION }) }}</span>
    </p>
    <label v-if="videoMode === 'task'" class="workflow-checkbox">
      <input type="checkbox" :checked="current.useContinuousShot || false" @change="emit('toggleContinuous', $event)" />
      <span>{{ t('连续长镜头模式（最多 {seconds} 秒，使用 extend_from 保持连续性）', { seconds: 30 }) }}</span>
    </label>
    <div class="workflow-actions">
      <button type="button" class="workflow-action-primary" :disabled="!canGenerateKeyframes" @click="emit('generateKeyframes')">{{ t('下一步 - 生成关键帧（{count} 个）', { count: pending.keyframes }) }}</button>
    </div>
    <p v-if="!canGenerateKeyframes" class="wf-hint">{{ t('添加镜头并填写每个镜头的画面描述后，即可生成关键帧。') }}</p>
  </div>

  <div v-else-if="current.stage === 'keyframes' && current.shots" class="workflow-stage-keyframes">
    <h3>{{ t('关键帧') }}</h3>
    <div class="workflow-keyframes">
      <div v-for="(shot, index) in current.shots" :key="shot.id" class="workflow-keyframe-card">
        <h4>{{ t('镜头 {number} ({duration}秒)', { number: shot.number, duration: shot.duration }) }}</h4>
        <img v-if="shot.keyframeUrl && shot.keyframeStatus === 'completed'" :src="shot.keyframeUrl" :alt="t('镜头 {number} 关键帧', { number: index + 1 })" />
        <p v-if="shot.keyframeStatus === 'pending'">{{ t('生成中...') }}</p>
        <div v-if="shot.keyframeStatus === 'failed'" class="workflow-error">
          <AlertCircle :size="16" />
          <div><p>{{ shot.keyframeError }}</p><button type="button" @click="emit('generateKeyframes', shot.id)">{{ t('重新生成') }}</button></div>
        </div>
        <p class="workflow-shot-desc">{{ shot.sceneDescription }}</p>
      </div>
    </div>
    <div class="workflow-actions">
      <button type="button" @click="emit('generateKeyframes')">{{ t('重新生成失败的关键帧') }}</button>
      <button type="button" class="workflow-action-primary" @click="emit('generateVideos')">
        {{ t('下一步 - 生成视频') }}
        <span v-if="current.useContinuousShot && continuousGenerations > 0"> {{ t('({count} 次生成)', { count: continuousGenerations }) }}</span>
        <span v-else-if="!current.useContinuousShot && pending.videos > 0"> {{ t('({count} 个)', { count: pending.videos }) }}</span>
      </button>
    </div>
    <p v-if="videoMode === 'task' && account.generationLimit <= 5" class="workflow-warning">
      {{ t('⚠️ Omni 每日额度有限（约 3-5 次），请谨慎使用。当前剩余额度：{remaining}', { remaining: account.generationLimit }) }}
    </p>
  </div>

  <div v-else-if="current.stage === 'videos' && current.shots" class="workflow-stage-videos">
    <h3>{{ t('镜头视频') }}</h3>
    <div class="workflow-videos">
      <div v-for="shot in current.shots" :key="shot.id" class="workflow-video-card">
        <h4>{{ t('镜头 {number} ({duration}秒)', { number: shot.number, duration: shot.duration }) }}</h4>
        <button v-if="shot.videoUrl && shot.videoStatus === 'completed'" type="button" class="workflow-play-media" @click="emit('playShot', shot)"><Play :size="16" />{{ t('播放镜头视频') }}</button>
        <p v-if="shot.videoStatus === 'pending'">{{ t('生成中...') }}</p>
        <div v-if="shot.videoStatus === 'failed'" class="workflow-error">
          <AlertCircle :size="16" />
          <div><p>{{ shot.videoError }}</p><button type="button" @click="emit('generateVideos', shot.id)">{{ t('重新生成') }}</button></div>
        </div>
      </div>
    </div>
    <div class="workflow-actions">
      <button type="button" @click="emit('generateVideos')">{{ t('重新生成失败的视频') }}</button>
      <button type="button" class="workflow-action-primary" @click="emit('generateMusicTrack')">{{ t('添加配乐（可选）') }}</button>
      <button type="button" @click="emit('assembleFinal', false)">{{ t('跳过配乐，开始合成') }}</button>
    </div>
  </div>

  <div v-else-if="current.stage === 'music' || current.stage === 'assembly'" class="workflow-stage-assembly">
    <h3>{{ t('合成成片') }}</h3>
    <div v-if="current.musicUrl" class="workflow-music">
      <h4>{{ t('背景音乐') }}</h4>
      <button type="button" class="workflow-play-media" @click="emit('playMusic')"><Play :size="16" />{{ t('播放背景音乐') }}</button>
    </div>
    <div v-if="current.musicStatus === 'failed'" class="workflow-error"><AlertCircle :size="16" /><p>{{ current.musicError }}</p></div>
    <p>{{ t('准备合成 {count} 个镜头{music}', { count: completedVideoShots.length, music: current.musicUrl ? t('和背景音乐') : '' }) }}</p>
    <p class="wf-hint">{{ t('合成会在浏览器本机完成，过程需要保持页面打开。') }}</p>
    <div class="workflow-actions">
      <button type="button" class="workflow-action-primary" @click="emit('assembleFinal', false)">{{ t('合成视频（无字幕）') }}</button>
      <button type="button" class="workflow-action-primary" @click="emit('assembleFinal', true)">{{ t('合成视频（含字幕）') }}</button>
      <button type="button" @click="emit('exportSRT')">{{ t('导出 SRT 字幕') }}</button>
    </div>
  </div>

  <div v-else-if="current.stage === 'complete'" class="workflow-stage-complete">
    <h3>{{ t('🎉 工作流完成') }}</h3>
    <div v-if="current.finalVideoUrl && current.finalVideoStatus === 'completed'" class="workflow-final-video">
      <h4>{{ t('成片') }}</h4>
      <button type="button" class="workflow-play-media" @click="emit('playFinal')"><Play :size="16" />{{ t('播放成片') }}</button>
      <button type="button" class="workflow-download" @click="emit('downloadFinal')"><Download :size="16" />{{ t('下载成片') }}</button>
    </div>
    <div v-if="current.finalVideoStatus === 'failed'" class="workflow-error"><AlertCircle :size="16" /><p>{{ current.finalVideoError }}</p></div>
    <div class="workflow-final-shots">
      <h4>{{ t('所有镜头') }}</h4>
      <div v-for="(shot, index) in current.shots || []" :key="shot.id" class="workflow-final-shot">
        <span>{{ t('镜头 {number}', { number: index + 1 }) }}</span>
        <button v-if="shot.videoUrl" type="button" class="workflow-play-media" @click="emit('playShot', shot)"><Play :size="15" />{{ t('播放') }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { AlertCircle, Download, Play } from 'lucide-vue-next';
import { calculateTotalDuration, type Shot, type VideoWorkflowProject } from '../lib/videoWorkflow';
import { OMNI_SEGMENT_DURATION } from '../lib/video';
import { t } from '../lib/i18n';
import type { AccountState } from '../lib/account';

interface PendingCounts { keyframes: number; videos: number }

defineProps<{
  current: VideoWorkflowProject;
  pending: PendingCounts;
  videoMode: 'task' | 'chat';
  account: AccountState;
  continuousGenerations: number;
  completedVideoShots: Shot[];
  canGenerateKeyframes: boolean;
}>();

const emit = defineEmits<{
  generateKeyframes: [id?: string];
  generateVideos: [id?: string];
  generateMusicTrack: [];
  assembleFinal: [includeSubtitles: boolean];
  exportSRT: [];
  playShot: [shot: Shot];
  playMusic: [];
  playFinal: [];
  downloadFinal: [];
  toggleContinuous: [event: Event];
}>();
</script>
