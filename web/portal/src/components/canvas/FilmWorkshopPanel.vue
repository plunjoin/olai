<template>
  <aside class="film-workshop-panel" :aria-label="t('设计稿')">
    <header class="film-workshop-head">
      <h2>{{ t('设计稿') }}</h2>
      <p>{{ t('剧情、风格和配乐写在这里，会带进每一镜的提示词。') }}</p>
    </header>

    <section class="film-workshop-section">
      <details class="film-workshop-guide" open>
        <summary>{{ t('使用指引') }}</summary>
        <ol class="film-guide-steps">
          <li>{{ t('在顶部打开「设计稿」，写下一句话创意，点「根据创意生成脚本和风格」。') }}</li>
          <li>{{ t('到左边角色库，为每个角色生成或上传设定图。') }}</li>
          <li>{{ t('在设计稿里点「按脚本生成分镜清单」，或选中成片后点「拆成这些分镜」。分镜会出现在左边列表。') }}</li>
          <li>{{ t('选中分镜后，在右边改提示词和关键帧，再逐个生成这一段。') }}</li>
          <li>{{ t('分镜视频齐了，中间时间轴会自动合成成片。可在那里调整顺序、裁切、字幕和配乐。') }}</li>
        </ol>
      </details>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('剧情') }}</h3>
      <label class="film-workshop-field">
        <span>{{ t('一句话创意') }}</span>
        <textarea
          :value="local.idea"
          rows="2"
          maxlength="2000"
          :placeholder="t('例如：雨夜老街，黄雨衣女孩找到未来的信')"
          @input="patch({ idea: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('剧情 / 脚本') }}</span>
        <textarea
          :value="local.script"
          rows="4"
          maxlength="8000"
          :placeholder="t('完整剧情或分场大纲。拆分镜时会参考这里。')"
          @input="patch({ script: inputValue($event) })"
        />
      </label>
      <div class="film-workshop-actions">
        <button type="button" class="film-workshop-primary" :disabled="busy || !canWriteScript" @click="emit('generateScript')">
          <Sparkles :size="14" />{{ local.script?.trim() ? t('重新生成脚本和风格') : t('根据创意生成脚本和风格') }}
        </button>
        <button type="button" :disabled="busy || !local.script?.trim()" @click="emit('generateShots')">
          <Clapperboard :size="14" />{{ t('按脚本生成分镜清单') }}
        </button>
      </div>
      <p v-if="scriptNotice" class="film-workshop-hint" role="status">{{ scriptNotice }}</p>
      <p class="film-workshop-hint">{{ t('生成脚本会同时写出美术风格、色调，并把角色外观和服装写进角色库和服装库。分镜清单会把对白、音效、景别、运镜和角色关联写到各分镜上。') }}</p>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('关键帧') }}</h3>
      <div class="film-workshop-actions">
        <button type="button" :disabled="busy || !missingKeyframes" @click="emit('generateKeyframes', 'missing')">{{ t('生成缺失关键帧') }}{{ missingKeyframes ? ' (' + missingKeyframes + ')' : '' }}</button>
        <button type="button" :disabled="busy || !failedKeyframes" @click="emit('generateKeyframes', 'failed')">{{ t('重新生成失败的关键帧') }}{{ failedKeyframes ? ' (' + failedKeyframes + ')' : '' }}</button>
      </div>
      <p class="film-workshop-hint">{{ keyframeSummary }}</p>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('风格锁定') }}</h3>
      <p class="film-workshop-hint">{{ t('美术风格会写入每一镜提示词，避免忽而写实忽而漫画。') }}</p>
      <label class="film-workshop-field">
        <span>{{ t('美术风格') }}</span>
        <input
          :value="local.styleBible?.artStyle || ''"
          maxlength="2000"
          :placeholder="t('例如：日系漫画、赛璐璐上色、清晰线稿、竖屏漫剧')"
          @input="patchStyle({ artStyle: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('色调') }}</span>
        <input
          :value="local.styleBible?.palette || ''"
          maxlength="1000"
          :placeholder="t('例如：潮湿霓虹、冷青与暖黄对比')"
          @input="patchStyle({ palette: inputValue($event) })"
        />
      </label>
      <p class="film-workshop-hint">{{ t('角色外观和服装在左边角色库、服装库里用设定图管理。') }}</p>
    </section>

    <section class="film-workshop-section film-library">
      <div class="film-workshop-section-head">
        <h3>{{ t('角色库 / 元素') }}</h3>
        <p class="film-workshop-hint">{{ t('角色库在左边那一列，可以生成设定图并挂到各个分镜。') }}</p>
      </div>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('连续性') }}</h3>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="!!local.useContinuousShot" @change="patch({ useContinuousShot: inputChecked($event) })" />
        <span>{{ t('连续长镜头（接着上一镜继续生成，让动作连下去）') }}</span>
      </label>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="local.usePreviousFrame !== false" @change="patch({ usePreviousFrame: inputChecked($event) })" />
        <span>{{ t('默认用上一镜真实末帧作为下一镜起始画面（连续动作）') }}</span>
      </label>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="local.includeSubtitles !== false" @change="patch({ includeSubtitles: inputChecked($event) })" />
        <span>{{ t('合成成片时烧入对白字幕') }}</span>
      </label>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('配乐') }}</h3>
      <div class="film-workshop-actions">
        <button type="button" :disabled="busy" @click="emit('generateMusic')">{{ local.musicUrl || hasMusicBlob ? t('重新生成配乐') : t('生成配乐') }}</button>
        <button type="button" :disabled="busy" @click="pickMusic">{{ t('上传配乐') }}</button>
        <button v-if="local.musicUrl || hasMusicBlob" type="button" @click="clearMusic">{{ t('清除配乐') }}</button>
      </div>
      <p v-if="local.musicStatus === 'pending'" class="film-workshop-hint">{{ t('配乐生成中…') }}</p>
      <p v-else-if="local.musicError" class="film-workshop-error">{{ local.musicError }}</p>
      <audio v-else-if="musicPreview" :src="musicPreview" controls class="film-workshop-audio" />
      <p v-else class="film-workshop-hint">{{ t('可选。合成成片时混入背景音乐。') }}</p>
    </section>

    <input ref="musicInput" hidden type="file" accept="audio/*" @change="onMusicPicked" />
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Clapperboard, Sparkles } from 'lucide-vue-next';
import { t } from '../../lib/i18n';
import {
  emptyStyleBible, workshopOf,
  type FilmWorkshop, type WorkshopStyleBible,
} from '../../lib/filmWorkshop';
import type { FilmCanvasProject } from '../../lib/filmCanvas';

const props = defineProps<{
  project: FilmCanvasProject;
  busy?: boolean;
  scriptNotice?: string;
  /** 正在生成设定图的角色 / 服装条目。 */
  sheetRunningIds?: string[];
  sheetErrors?: Record<string, string>;
  /** 画布上选中的分镜数；为 0 时「挂到分镜」作用于全部分镜。 */
  selectedShots?: number;
  missingKeyframes?: number;
  failedKeyframes?: number;
  shotCount?: number;
}>();

const emit = defineEmits<{
  change: [workshop: FilmWorkshop];
  generateScript: [];
  generateShots: [];
  generateKeyframes: [scope: 'missing' | 'failed'];
  generateMusic: [];
  uploadMusic: [file: File];
  uploadElementRef: [elementId: string, file: File];
  generateElementSheet: [elementIds: string[]];
  linkElement: [elementId: string, scope: 'selected' | 'all'];
  unlinkElement: [elementId: string];
}>();

const musicInput = ref<HTMLInputElement | null>(null);
const objectUrls = new Map<string, string>();

const canWriteScript = computed(() => !!(local.value.idea?.trim() || local.value.script?.trim()));
const keyframeSummary = computed(() => props.shotCount
  ? t('共 {total} 个分镜，缺关键帧 {missing} 个，失败 {failed} 个。关键帧会作为该分镜生成视频时的参考图。', { total: props.shotCount, missing: props.missingKeyframes ?? 0, failed: props.failedKeyframes })
  : t('还没有分镜。先拆分镜或按脚本生成分镜清单。'));
const local = computed(() => workshopOf(props.project));
const musicBlobKeys = new WeakMap<Blob, number>();
let musicBlobKeySeq = 0;
function revokeMusicPreviewUrls() {
  for (const [key, url] of [...objectUrls.entries()]) {
    if (!key.startsWith('music:')) continue;
    URL.revokeObjectURL(url);
    objectUrls.delete(key);
  }
}
// 模板表达式里的 Blob 会解析成组件实例属性（undefined），instanceof 直接抛错，所以在脚本里判断。
const hasMusicBlob = computed(() => local.value.musicBlob instanceof Blob);
const musicPreview = computed(() => {
  const ws = local.value;
  // 只用真正的 Blob：序列化后的普通对象会让 createObjectURL 抛错。
  if (ws.musicBlob instanceof Blob) {
    let id = musicBlobKeys.get(ws.musicBlob);
    if (!id) {
      id = ++musicBlobKeySeq;
      musicBlobKeys.set(ws.musicBlob, id);
    }
    const key = 'music:' + id;
    const existing = objectUrls.get(key);
    if (existing) return existing;
    revokeMusicPreviewUrls();
    const url = URL.createObjectURL(ws.musicBlob);
    objectUrls.set(key, url);
    return url;
  }
  revokeMusicPreviewUrls();
  // 同站 /api/media/… 可直接播；外链留给服务端内联，避免 CSP 拦截。
  const url = ws.musicUrl || '';
  return url.startsWith('/') || url.startsWith('blob:') ? url : '';
});

function inputValue(event: Event) {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}
function inputChecked(event: Event) {
  return (event.target as HTMLInputElement).checked;
}
function patch( partial: Partial<FilmWorkshop>) {
  emit('change', { ...local.value, ...partial });
}
function patchStyle(partial: Partial<WorkshopStyleBible>) {
  const style = { ...emptyStyleBible(), ...(local.value.styleBible || {}), ...partial };
  patch({ styleBible: style });
}
function pickMusic() { musicInput.value?.click(); }
function onMusicPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) emit('uploadMusic', file);
}
function clearMusic() {
  patch({ musicUrl: undefined, musicBlob: undefined, musicStatus: 'idle', musicError: undefined });
}

onBeforeUnmount(() => {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url);
  objectUrls.clear();
});
</script>

<style scoped>
.film-workshop-panel {
  flex: 0 0 auto;
  width: min(340px, 100%);
  max-height: 100%;
  overflow: auto;
  padding: 16px 14px 28px;
  border-right: 1px solid #e6e4ef;
  background: #fbfafd;
  color: var(--text-primary, #1d1b24);
}
.film-workshop-head h2 { margin: 0 0 6px; font-size: 16px; }
.film-workshop-head p, .film-workshop-hint { margin: 0 0 10px; color: var(--text-secondary, #6b6578); font-size: 12px; line-height: 1.45; }
.film-workshop-section { margin-top: 18px; }
.film-workshop-section h3 { margin: 0 0 8px; font-size: 13px; font-weight: 700; }
.film-workshop-section-head { display: grid; gap: 8px; margin-bottom: 8px; }
.film-workshop-field { display: grid; gap: 4px; margin-bottom: 8px; font-size: 12px; color: var(--text-secondary, #6b6578); }
.film-workshop-field input, .film-workshop-field textarea {
  width: 100%; border: 1px solid #ddd8e8; border-radius: 8px; padding: 8px 10px;
  font: inherit; color: inherit; background: #fff; resize: vertical;
}
.film-workshop-kinds { display: flex; flex-wrap: wrap; gap: 4px; }
.film-workshop-kinds button, .film-workshop-actions button, .film-workshop-ref button, .film-workshop-remove {
  border: 1px solid #ddd8e8; border-radius: 8px; background: #fff; padding: 6px 10px; font: inherit; cursor: pointer;
}
.film-workshop-kinds button[aria-selected='true'] { color: #6d55d9; background: #f0edff; border-color: #cfc6f3; }
.film-workshop-primary { color: #fff !important; background: #6d55d9 !important; border-color: #6d55d9 !important; }
.film-workshop-actions button:disabled { opacity: .5; cursor: not-allowed; }
.film-workshop-actions button { display: inline-flex; align-items: center; gap: 4px; }
.film-workshop-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.film-workshop-list { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 4px; }
.film-workshop-list li { display: flex; gap: 4px; align-items: stretch; }
.film-workshop-list li.is-selected .film-workshop-item { background: #f0edff; border-color: #cfc6f3; }
.film-workshop-item {
  flex: 1; text-align: left; border: 1px solid #ece9f4; border-radius: 8px; background: #fff; padding: 8px 10px; cursor: pointer;
}
.film-workshop-item strong { display: block; font-size: 13px; }
.film-workshop-item span { display: block; margin-top: 2px; color: var(--text-secondary, #6b6578); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-workshop-editor { border: 1px solid #e6e4ef; border-radius: 10px; padding: 10px; background: #fff; }
.film-workshop-ref { display: grid; gap: 6px; margin-top: 8px; font-size: 12px; }
.film-workshop-ref-preview { display: flex; align-items: center; gap: 8px; }
.film-workshop-ref-preview img { width: 56px; height: 56px; object-fit: cover; border-radius: 8px; background: #eee; }
.film-workshop-check { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px; font-size: 12px; line-height: 1.4; }
.film-workshop-audio { width: 100%; margin-top: 6px; }
.film-workshop-error { color: #a93227; font-size: 12px; }

/* 角色库 / 服装库：以设定图卡片为主 */
.film-workshop-panel button { white-space: nowrap; flex: 0 0 auto; }
.film-workshop-kinds button small { opacity: .7; font-size: 10px; }
.film-library-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 8px; }
.film-library-card {
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
  border: 1px solid #e6e4ef; border-radius: 10px; background: #fff; padding: 6px;
}
.film-library-card.is-selected { border-color: #6d55d9; box-shadow: 0 0 0 2px #e4defb; }
.film-library-thumb {
  position: relative; display: block; width: 100%; aspect-ratio: 3 / 4; padding: 0 !important;
  border: 0 !important; border-radius: 8px !important; overflow: hidden; background: #f1eff7 !important; cursor: pointer;
}
.film-library-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.film-library-placeholder {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: #8b84a3; background: repeating-linear-gradient(135deg, #f4f2fa 0 10px, #eeebf6 10px 20px);
}
.film-library-placeholder small { font-size: 11px; }
.film-library-busy {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,.75); color: #6d55d9; font-size: 12px; font-weight: 600;
}
.film-library-badge {
  position: absolute; left: 6px; top: 6px; padding: 2px 6px; border-radius: 999px;
  background: rgba(29,27,36,.72); color: #fff; font-size: 10px;
}
.film-library-meta { min-width: 0; padding: 0 2px; }
.film-library-meta strong { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-library-meta span {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin-top: 2px; color: var(--text-secondary, #6b6578); font-size: 11px; line-height: 1.35;
}
.film-library-card-actions, .film-library-detail-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.film-library-card-actions button, .film-library-detail-actions button, .film-library-empty button, .film-library-delete {
  display: inline-flex; align-items: center; gap: 3px;
  border: 1px solid #ddd8e8; border-radius: 8px; background: #fff; padding: 5px 8px; font: inherit; font-size: 12px; cursor: pointer;
}
.film-library-card-actions button:disabled, .film-library-detail-actions button:disabled { opacity: .5; cursor: not-allowed; }
.film-library-card .film-workshop-error { margin: 0; }
.film-library-empty {
  display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center;
  padding: 18px 12px; margin-bottom: 8px; border: 1px dashed #d6d0e6; border-radius: 10px; color: #8b84a3;
}
.film-library-empty p { margin: 0; font-size: 12px; line-height: 1.45; }
.film-library-detail { display: grid; gap: 8px; }
.film-library-detail-head { display: flex; align-items: center; gap: 8px; }
.film-library-detail-thumb {
  flex: 0 0 auto; width: 48px; height: 64px; border-radius: 8px; overflow: hidden; background: #f1eff7;
  display: flex; align-items: center; justify-content: center; color: #8b84a3;
}
.film-library-detail-thumb img { width: 100%; height: 100%; object-fit: cover; }
.film-library-detail-title { flex: 1 1 auto; min-width: 0; }
.film-library-detail-title strong { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-library-detail-title span { display: block; margin-top: 2px; font-size: 11px; color: var(--text-secondary, #6b6578); }
.film-library-detail .film-workshop-remove { margin-left: auto; }
.film-library-text { border-top: 1px solid #eeecf4; padding-top: 6px; }
.film-library-text summary { cursor: pointer; font-size: 12px; color: var(--text-secondary, #6b6578); margin-bottom: 6px; }
.film-library-delete { justify-self: start; color: #a93227; }
@media (max-width: 960px) {
  .film-workshop-panel { width: 100%; max-height: 42dvh; border-right: 0; border-bottom: 1px solid #e6e4ef; }
}

.film-workshop-guide {
  border: 1px solid #e6e4ef;
  border-radius: 10px;
  background: #fff;
  padding: 8px 10px;
}
.film-workshop-guide summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary, #1d1b24);
}
.film-guide-steps {
  margin: 8px 0 0;
  padding-left: 18px;
  display: grid;
  gap: 6px;
  color: var(--text-secondary, #6b6578);
  font-size: 12px;
  line-height: 1.45;
}
.film-guide-steps li { margin: 0; }
</style>
