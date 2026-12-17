<template>
  <AppDialog labelled-by="work-editor-title" class-name="work-editor-dialog" :close-on-backdrop="!saving" @close="close">
    <div class="work-editor-inner" :class="{ 'is-music': showMusic }">
      <div class="modal-heading">
        <div>
          <h2 id="work-editor-title">{{ t('编辑作品信息') }}</h2>
          <p class="tag-editor-sub">{{ showMusic ? t('名称和描述会公开显示。音乐作品还可以更换封面、歌词和时间轴。') : t('名称会显示在作品广场和我的库中，描述会作为作品提示词公开展示。') }}</p>
        </div>
        <button type="button" class="icon-button" :aria-label="t('关闭弹窗')" :disabled="saving" @click="close"><X :size="18" /></button>
      </div>

      <div class="tag-editor-body work-editor-body">
        <p v-if="error" class="auth-error" role="alert">{{ error }}</p>

        <label class="work-editor-field">
          <span>{{ t('作品名称') }}</span>
          <input
            v-model="title"
            data-dialog-focus
            maxlength="80"
            :disabled="saving"
            :placeholder="titleFallback"
            @input="error = ''"
          />
          <small>{{ t('留空时自动使用提示词的第一行。') }}</small>
        </label>

        <label class="work-editor-field">
          <span>{{ t('作品描述') }}</span>
          <textarea
            v-model="prompt"
            rows="6"
            maxlength="16000"
            :disabled="saving"
            :placeholder="t('这件作品的想法、画面或氛围…')"
            @input="error = ''"
          />
        </label>

        <div v-if="showMusic" class="work-editor-field">
          <span>{{ t('专辑封面（选填）') }}</span>
          <div v-if="coverPreview" class="work-editor-cover">
            <img :src="coverPreview" :alt="t('当前专辑封面')" />
          </div>
          <small v-else>{{ t('当前没有封面。') }}</small>
          <label class="work-editor-check">
            <input v-model="removeCover" type="checkbox" :disabled="saving || coverPending || !asset.coverUrl" @change="error = ''" />
            {{ t('移除当前封面') }}
          </label>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            :disabled="saving || coverPending || removeCover"
            :aria-label="t('更换封面')"
            @change="onCover"
          />
          <small v-if="coverPending">{{ t('封面绘制中，暂时无法更换。') }}</small>
          <small v-else>{{ t('支持 PNG、JPEG、WebP 或 GIF，不超过 8 MB。') }}</small>
        </div>

        <label v-if="showMusic" class="work-editor-field">
          <span>{{ t('歌词（选填）') }}</span>
          <textarea
            v-model="lyrics"
            rows="5"
            maxlength="64000"
            :disabled="saving"
            :placeholder="t('纯文本歌词，显示在作品详情。')"
            @input="error = ''"
          />
          <small>{{ t('播放已有时间轴时，以时间轴为准。') }}</small>
        </label>

        <div v-if="showMusic" class="work-editor-field">
          <span>{{ t('LRC 时间轴歌词（选填）') }}</span>
          <textarea
            v-model="lrc"
            rows="5"
            maxlength="64000"
            :disabled="saving"
            :placeholder="t('[00:12.00]第一句歌词')"
            @input="error = ''"
          />
          <input
            type="file"
            accept=".lrc,.txt,text/plain"
            :disabled="saving"
            :aria-label="t('选择 LRC 文件')"
            @change="onLrcFile"
          />
          <small>{{ t('可以直接粘贴，也可以选择 .lrc 文件自动填入。') }}</small>
        </div>
      </div>

      <DialogFooter class-name="modal-footer">
        <button type="button" class="secondary-button" :disabled="saving" @click="close">{{ t('取消') }}</button>
        <button type="button" class="primary-button" :disabled="saving || coverReading || !changed" @click="save">
          {{ saving ? t('保存中…') : t('保存修改') }}
        </button>
      </DialogFooter>
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { DialogFooter } from 'familiar-vue/layout';
import AppDialog from './AppDialog.vue';
import { notify } from '../composables/ui';
import { galleryTitle } from '../lib/galleryDetail';
import { t } from '../lib/i18n';
import { parseLRC } from '../lib/lrc';
import { put } from '../lib/storage';
import { leakedTitle } from '../lib/titles';
import type { Asset, WorkMetaChange } from '../lib/types';

const COVER_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const MAX_LYRIC_RUNES = 64000;

const props = defineProps<{
  asset: Asset;
  /** Library music works can change the cover and lyrics. The plaza only renames. */
  musicExtras?: boolean;
  /** Overrides local storage: the plaza saves through the owner meta endpoint. */
  save?: (updated: Asset, change: WorkMetaChange) => Promise<Partial<Asset> | void>;
}>();
const emit = defineEmits<{ close: []; saved: [asset: Asset] }>();

const showMusic = computed(() => !!props.musicExtras && props.asset.kind === 'music');
const coverPending = computed(() => props.asset.coverStatus === 'pending');

// Only an explicit title is edited. A stored instruction echo is not a name, so
// the field starts empty instead of offering that text back as the title.
const storedTitle = props.asset.title?.trim() || '';
const initialTitle = leakedTitle(storedTitle) ? '' : storedTitle;
const initialPrompt = props.asset.prompt || '';
const initialLyrics = props.asset.lyrics || '';
const initialLrc = props.asset.lrc || '';
const titleFallback = galleryTitle(props.asset);
const title = ref(initialTitle);
const prompt = ref(initialPrompt);
const lyrics = ref(initialLyrics);
const lrc = ref(initialLrc);
const removeCover = ref(false);
const coverData = ref('');
const coverReading = ref(false);
const saving = ref(false);
const error = ref('');

const coverPreview = computed(() => (removeCover.value ? '' : (coverData.value || props.asset.coverUrl || '')));
const titleChanged = computed(() => title.value.trim() !== initialTitle);
const promptChanged = computed(() => prompt.value !== initialPrompt);
const lyricsChanged = computed(() => showMusic.value && lyrics.value !== initialLyrics);
const lrcChanged = computed(() => showMusic.value && lrc.value !== initialLrc);
const coverChanged = computed(() => showMusic.value && (removeCover.value || !!coverData.value));
const changed = computed(() => titleChanged.value || promptChanged.value || lyricsChanged.value || lrcChanged.value || coverChanged.value);

function runeCount(value: string) { return [...value].length; }
function close() { if (!saving.value) emit('close'); }

function onCover(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = input.files?.[0];
  input.value = '';
  if (!selected) return;
  if (!COVER_TYPES.has(selected.type)) {
    error.value = t('封面需要是图片文件。');
    return;
  }
  if (!selected.size || selected.size > MAX_COVER_BYTES) {
    error.value = t('封面文件为空或超过 8 MB。');
    return;
  }
  const reader = new FileReader();
  coverReading.value = true;
  reader.onload = () => {
    coverReading.value = false;
    const result = typeof reader.result === 'string' ? reader.result : '';
    if (!result.startsWith('data:image/')) {
      error.value = t('封面需要是图片文件。');
      return;
    }
    coverData.value = result;
    removeCover.value = false;
    error.value = '';
  };
  reader.onerror = () => {
    coverReading.value = false;
    error.value = t('封面需要是图片文件。');
  };
  reader.readAsDataURL(selected);
}

async function onLrcFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = input.files?.[0];
  input.value = '';
  if (!selected) return;
  if (!selected.size || selected.size > 256 * 1024) {
    error.value = t('LRC 文件不能超过 256 KB。');
    return;
  }
  try {
    const text = await selected.text();
    if (runeCount(text) > MAX_LYRIC_RUNES) {
      error.value = t('LRC 歌词不能超过 64000 个字符。');
      return;
    }
    lrc.value = text;
    error.value = '';
  } catch {
    error.value = t('LRC 歌词格式不正确，请检查时间标签。');
  }
}

async function save() {
  if (saving.value || coverReading.value || !changed.value) return;
  if (showMusic.value) {
    if (runeCount(lyrics.value) > MAX_LYRIC_RUNES) {
      error.value = t('歌词不能超过 64000 个字符。');
      return;
    }
    if (runeCount(lrc.value) > MAX_LYRIC_RUNES) {
      error.value = t('LRC 歌词不能超过 64000 个字符。');
      return;
    }
    if (lrc.value.trim() && parseLRC(lrc.value).length === 0) {
      error.value = t('LRC 歌词格式不正确，请检查时间标签。');
      return;
    }
  }
  saving.value = true;
  error.value = '';
  try {
    const updated = { ...props.asset, prompt: prompt.value } as Asset;
    const dropLeakedTitle = !titleChanged.value && leakedTitle(storedTitle);
    if (titleChanged.value) updated.title = title.value.trim();
    else if (dropLeakedTitle) updated.title = '';
    if (lyricsChanged.value) {
      const text = lyrics.value.trim();
      if (text) updated.lyrics = text;
      else { delete updated.lyrics; delete updated.lyricsUrl; }
    }
    if (lrcChanged.value) {
      const text = lrc.value.trim();
      if (text) {
        updated.lrc = text;
        updated.lrcSource = 'manual';
        delete updated.lrcError;
      } else {
        delete updated.lrc;
        delete updated.lrcUrl;
        delete updated.lrcSource;
        delete updated.lrcError;
      }
    }
    if (coverChanged.value && removeCover.value) {
      delete updated.coverUrl;
      delete updated.coverStatus;
      delete updated.coverError;
    } else if (coverChanged.value && coverData.value) {
      updated.coverUrl = coverData.value;
      updated.coverStatus = 'completed';
      delete updated.coverError;
    }
    const change: WorkMetaChange = {
      title: titleChanged.value || dropLeakedTitle,
      prompt: promptChanged.value,
      lyrics: lyricsChanged.value,
      lrc: lrcChanged.value,
      cover: coverChanged.value,
    };
    let saved = updated;
    if (props.save) {
      const patch = await props.save(updated, change);
      if (patch) saved = { ...updated, ...patch } as Asset;
    } else {
      await put('assets', updated);
    }
    notify(t('作品信息已保存。'));
    emit('saved', saved);
    emit('close');
  } catch (failure) {
    error.value = failure instanceof Error ? t(failure.message) : t('作品信息保存失败，请稍后重试。');
  } finally {
    saving.value = false;
  }
}
</script>
