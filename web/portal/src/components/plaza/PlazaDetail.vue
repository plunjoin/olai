<template>
  <article
    ref="articleRef"
    class="plaza-detail"
    :class="{ 'is-closing': closing }"
    tabindex="-1"
    :aria-label="t('{kind}作品详情：{title}', { kind: kindLabel, title })"
  >
    <section class="plaza-detail-stage-wrap" :aria-label="t('作品展示')">
      <div ref="stageRef" class="plaza-detail-stage" :class="[`is-${asset.kind}`, { 'has-album': albumFrames.length > 1 }]">
        <template v-if="asset.kind === 'image'">
          <div class="plaza-detail-frame">
            <img
              v-if="thumbSrc"
              :key="`thumb-${frameIndex}`"
              class="plaza-detail-image is-thumb"
              :class="{ 'is-hidden': imageLoaded || imageFailed }"
              :src="thumbSrc"
              alt=""
              aria-hidden="true"
              draggable="false"
            />
            <img
              v-if="fullSrc && !imageFailed"
              :key="`full-${frameIndex}`"
              ref="stageImageRef"
              class="plaza-detail-image is-full"
              :class="{ 'is-loaded': imageLoaded }"
              :src="fullSrc"
              :alt="imageAlt"
              draggable="false"
              @load="imageLoaded = true"
              @error="imageFailed = true"
            />
            <div v-if="!fullSrc || imageFailed" class="plaza-detail-missing">
              <ImageIcon :size="30" />
              <strong>{{ t('图片暂不可用') }}</strong>
            </div>
          </div>
          <div v-if="albumFrames.length > 1" class="plaza-detail-album" role="tablist" :aria-label="t('图集')">
            <button
              v-for="(frame, index) in albumFrames"
              :key="index"
              type="button"
              role="tab"
              class="plaza-detail-album-frame"
              :class="{ 'is-selected': index === frameIndex }"
              :aria-selected="index === frameIndex"
              :aria-label="t('第 {index} 张，共 {n} 张', { index: index + 1, n: albumFrames.length })"
              @click="selectFrame(index)"
            >
              <img :src="frame.thumb || frame.full" alt="" />
            </button>
          </div>
        </template>

        <template v-else-if="asset.kind === 'video'">
          <div
            v-if="asset.url"
            ref="videoHostRef"
            class="plaza-detail-video-stage"
            :class="{ 'is-active': videoActive }"
          >
            <img
              v-if="!videoActive && (asset.coverUrl || thumbSrc)"
              class="plaza-detail-video-cover"
              :src="asset.coverUrl || thumbSrc"
              alt=""
              draggable="false"
            />
            <button
              v-if="!videoActive"
              type="button"
              class="plaza-detail-video-play"
              :aria-label="t('播放视频')"
              @click="playVideo"
            >
              <Play :size="24" class="play-icon-offset" />
              <span>{{ t('播放') }}</span>
            </button>
            <button
              v-else
              type="button"
              class="plaza-detail-video-tap"
              :aria-label="playing ? t('暂停') : t('播放')"
              @click="toggle"
            />
            <div v-if="videoActive && !playing" class="plaza-detail-video-center" aria-hidden="true">
              <Play :size="26" class="play-icon-offset" />
            </div>
            <div v-if="videoActive" class="plaza-detail-video-controls" @click.stop>
              <div class="plaza-detail-video-progress">
                <input
                  type="range"
                  min="0"
                  :max="duration || 100"
                  step="0.1"
                  :value="Math.min(currentTime, duration || 100)"
                  :aria-label="t('播放进度')"
                  :style="{ background: `linear-gradient(to right, #fff ${videoProgress}%, rgba(255,255,255,0.28) ${videoProgress}%)` }"
                  @input="seek(Number(($event.target as HTMLInputElement).value))"
                />
              </div>
              <div class="plaza-detail-video-controls-row">
                <button type="button" :aria-label="playing ? t('暂停') : t('播放')" @click="toggle">
                  <Pause v-if="playing" :size="15" /><Play v-else :size="15" class="play-icon-offset" />
                </button>
                <span class="plaza-detail-video-time">{{ formatClock(currentTime) }} / {{ formatClock(duration) }}</span>
                <span class="plaza-detail-video-controls-spacer" />
                <button type="button" :aria-label="isMuted ? t('取消静音') : t('静音')" @click="toggleMute">
                  <VolumeX v-if="isMuted" :size="15" /><Volume2 v-else :size="15" />
                </button>
                <button type="button" :aria-label="t('大屏观看')" @click="openTheater">
                  <Maximize2 :size="15" />
                </button>
              </div>
            </div>
          </div>
          <div v-else class="plaza-detail-missing">
            <Video :size="30" />
            <strong>{{ t('视频暂不可用') }}</strong>
          </div>
        </template>

        <template v-else>
          <div class="plaza-detail-music">
            <div class="plaza-detail-cover">
              <img v-if="(fullSrc || thumbSrc) && !imageFailed" :src="fullSrc || thumbSrc" :alt="t('{title}封面', { title })" @error="imageFailed = true" />
              <div v-else class="plaza-detail-cover-fallback"><Music2 :size="52" /><span>{{ title }}</span></div>
              <button
                type="button"
                class="plaza-detail-play"
                :disabled="!asset.url"
                :aria-label="playing ? t('暂停') : t('播放')"
                @click="toggleMusic"
              >
                <Pause v-if="playing" :size="24" /><Play v-else :size="24" class="play-icon-offset" />
              </button>
            </div>
            <strong>{{ title }}</strong>
            <span>{{ asset.song?.style || t('原创音乐') }}</span>
          </div>
        </template>

        <div class="plaza-detail-stage-actions">
          <button type="button" :aria-label="t('分享作品')" :title="t('分享作品')" @click="emit('share', asset)">
            <Share2 :size="16" />
          </button>
          <button v-if="asset.kind === 'image' && fullSrc" type="button" :aria-label="t('查看大图')" :title="t('查看大图')" @click="lightbox = true">
            <Maximize2 :size="16" />
          </button>
        </div>
        <button type="button" class="plaza-detail-back" :aria-label="backLabel || t('返回作品广场')" :title="backLabel || t('返回作品广场')" @click="requestClose">
          <ArrowLeft :size="19" />
        </button>
      </div>
    </section>

    <aside class="plaza-detail-side">
      <div class="plaza-detail-actions">
        <button
          type="button"
          class="plaza-detail-action"
          :class="{ 'is-active': favorite }"
          :aria-label="favorite ? t('取消收藏') : t('收藏作品')"
          :aria-pressed="favorite"
          @click="emit('favorite', asset)"
        >
          <Heart :size="18" :fill="favorite ? 'currentColor' : 'none'" /><span>{{ compactCount(asset.favoriteCount) }}</span>
        </button>
        <button type="button" class="plaza-detail-action" :aria-label="t('查看评论')" @click="scrollToComments">
          <MessageCircle :size="18" /><span>{{ compactCount(commentTotal) }}</span>
        </button>
        <button type="button" class="plaza-detail-action" :aria-label="t('分享作品')" :title="t('分享作品')" @click="emit('share', asset)">
          <Share2 :size="18" />
        </button>
        <div class="plaza-detail-more-wrap">
          <button type="button" class="plaza-detail-action" :aria-label="t('更多操作')" :aria-expanded="moreOpen" @click.stop="toggleMore">
            <Ellipsis :size="18" />
          </button>
          <div v-if="moreOpen" class="plaza-card-menu is-detail" role="menu" @click.stop>
            <button v-if="asset.owner" type="button" role="menuitem" @click="moreAction('edit')"><PenLine :size="14" />{{ t('编辑作品信息') }}</button>
            <button type="button" role="menuitem" @click="moreAction('download')"><Download :size="14" />{{ t('下载作品') }}</button>
            <button type="button" role="menuitem" @click="moreAction('share')"><Share2 :size="14" />{{ t('分享作品') }}</button>
            <button type="button" role="menuitem" class="is-danger" @click="moreAction('report')"><Flag :size="14" />{{ t('举报作品') }}</button>
          </div>
        </div>
        <span class="plaza-detail-actions-spacer" />
        <span class="plaza-detail-kind">
          <ImageIcon v-if="asset.kind === 'image'" :size="13" />
          <Video v-else-if="asset.kind === 'video'" :size="13" />
          <Music2 v-else :size="13" />
          {{ kindLabel }}
        </span>
      </div>

      <component :is="asset.author?.id ? 'RouterLink' : 'div'" class="plaza-detail-author" :to="asset.author?.id ? `/u/${asset.author.id}` : undefined">
        <AccountAvatar :name="authorName" :avatar="asset.author?.avatar" :size="32" />
        <div>
          <strong>{{ authorName }}</strong>
          <span>{{ t('发布于 {date}', { date: publishedAt }) }}</span>
        </div>
      </component>

      <div ref="scrollRef" class="plaza-detail-scroll">
        <h1>{{ title }}</h1>
        <div v-if="asset.tags?.length" class="plaza-detail-tags" :aria-label="t('作品标签')">
          <button
            v-for="tag in asset.tags"
            :key="tag"
            type="button"
            :title="t('按标签筛选：{tag}', { tag })"
            @click="emit('tag', tag)"
          >#{{ tag }}</button>
        </div>
        <section v-if="asset.prompt" class="plaza-detail-prompt-block" :aria-label="t('提示词')">
          <header class="plaza-detail-section-head">
            <h2>{{ t('提示词') }}</h2>
            <button
              type="button"
              class="plaza-detail-copy"
              :class="{ 'is-copied': copyState === 'copied', 'is-failed': copyState === 'failed' }"
              :aria-label="t('复制提示词')"
              @click="copyPrompt"
            >
              <Check v-if="copyState === 'copied'" :size="13" />
              <Copy v-else :size="13" />
              {{ copyState === 'copied' ? t('已复制') : copyState === 'failed' ? t('复制失败') : t('复制') }}
            </button>
          </header>
          <p class="plaza-detail-prompt" :class="{ 'is-expanded': promptExpanded }">{{ asset.prompt }}</p>
          <button v-if="promptLong" type="button" class="plaza-detail-prompt-toggle" @click="promptExpanded = !promptExpanded">
            {{ promptExpanded ? t('收起') : t('展开全部') }}
          </button>
        </section>

        <section class="plaza-detail-params" :aria-label="t('作品参数')">
          <header class="plaza-detail-section-head"><h2>{{ t('作品参数') }}</h2></header>
          <dl>
            <div v-for="parameter in parameters" :key="parameter.label">
              <dt>{{ parameter.label }}</dt>
              <dd>{{ parameter.value }}</dd>
            </div>
          </dl>
        </section>

        <div class="plaza-detail-stats">
          <span><Eye :size="14" />{{ compactCount(asset.views) }}</span>
          <span><Download :size="14" />{{ compactCount(asset.downloads) }}</span>
          <span><Bookmark :size="14" />{{ compactCount(asset.favoriteCount) }}</span>
        </div>

        <section ref="commentsRef" class="plaza-detail-comments" :aria-label="t('评论')">
          <header class="plaza-detail-comments-head">
            <h2>{{ t('评论') }}<span v-if="commentTotal">{{ commentTotal }}</span></h2>
            <span v-if="commentsLoading" class="plaza-detail-comments-loading">{{ t('正在加载评论…') }}</span>
          </header>

          <div v-if="commentsError" class="plaza-detail-comments-state">
            <span>{{ commentsError }}</span>
            <button type="button" @click="loadComments(0)">{{ t('重试') }}</button>
          </div>
          <div v-else-if="commentsLoading && !comments.length" class="plaza-comment-skeletons" aria-hidden="true">
            <div v-for="index in 2" :key="index" class="plaza-comment-skeleton"><i /><span><b /><em /></span></div>
          </div>
          <div v-else-if="!comments.length" class="plaza-detail-comments-state is-empty">
            <MessageCircle :size="22" />
            <span>{{ t('还没有评论，来留下第一句吧。') }}</span>
          </div>
          <div v-else class="plaza-comment-list">
            <article v-for="comment in comments" :key="comment.id" class="plaza-comment">
              <header>
                <component :is="comment.author.id ? 'RouterLink' : 'span'" class="plaza-comment-person" :to="comment.author.id ? `/u/${comment.author.id}` : undefined">
                  <AccountAvatar :name="comment.author.name" :avatar="comment.author.avatar" :size="30" />
                  <strong>{{ comment.author.name }}</strong>
                </component>
                <time :datetime="new Date(comment.createdAt).toISOString()">{{ relativeTime(comment.createdAt) }}</time>
              </header>
              <p><template v-for="(part, index) in mentionParts(comment.body)" :key="index"><RouterLink v-if="part.handle" class="plaza-mention" :to="`/u/${part.handle}`">{{ part.text }}</RouterLink><template v-else>{{ part.text }}</template></template></p>
            </article>
            <button v-if="commentsNext !== null" type="button" class="plaza-comment-more" :disabled="commentsLoading" @click="loadComments(commentsNext, true)">
              {{ commentsLoading ? t('正在加载评论…') : t('加载更多评论') }}
            </button>
          </div>
        </section>
      </div>

      <footer class="plaza-detail-composer">
        <template v-if="user">
          <AccountAvatar :name="userName" :avatar="user.avatar" :size="26" />
          <div class="plaza-detail-composer-box">
            <MentionMenu
              ref="mentionMenu"
              :open="mentionOpen"
              :people="mentionPeople"
              :loading="mentionLoading"
              :error="mentionError"
              :idle="mentionIdle"
              @pick="pickMention"
            />
            <textarea
              ref="commentBox"
              v-model="commentDraft"
              rows="1"
              maxlength="500"
              :placeholder="t('添加评论…')"
              :aria-label="t('添加评论')"
              :aria-expanded="mentionOpen"
              aria-autocomplete="list"
              @input="onCommentInput"
              @keydown="onCommentKey"
              @keydown.enter.exact="onComposerEnter"
              @blur="closeMentionSoon"
            />
            <button type="button" class="plaza-detail-send" :disabled="!canComment" :aria-label="t('发送评论')" :title="t('发送评论')" @click="submitComment">
              <LoaderCircle v-if="commentBusy" :size="16" class="spin" /><Send v-else :size="16" />
            </button>
          </div>
        </template>
        <template v-else>
          <div class="plaza-detail-login">
            <span>{{ t('登录后参与评论') }}</span>
            <button type="button" @click="emit('login')">{{ t('去登录') }}</button>
          </div>
        </template>
      </footer>
    </aside>

    <Teleport to="body">
      <div v-if="lightbox" class="plaza-lightbox" role="dialog" aria-modal="true" :aria-label="t('查看大图')" @click.self="lightbox = false">
        <button type="button" class="plaza-lightbox-close" :aria-label="t('关闭')" @click="lightbox = false"><X :size="20" /></button>
        <img v-if="fullSrc" :src="fullSrc" :alt="title" />
      </div>
    </Teleport>
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  Download,
  Ellipsis,
  Eye,
  Flag,
  Heart,
  Image as ImageIcon,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Music2,
  Pause,
  PenLine,
  Play,
  Send,
  Share2,
  Video,
  X,
  Volume2,
  VolumeX,
} from 'lucide-vue-next';
import AccountAvatar from '../AccountAvatar.vue';
import MentionMenu from '../MentionMenu.vue';
import {
  getGalleryComments, postGalleryComment, type GalleryCommentsPage,
} from '../../lib/gallery';
import { galleryKindLabel, galleryParameters, galleryPublishedAt, galleryTitle } from '../../lib/galleryDetail';
import { intlLocale, t } from '../../lib/i18n';
import { applyMention, mentionTokenAtCaret, splitMentions, type MentionToken } from '../../lib/mentions';
import { searchUsers, type ShareUser } from '../../lib/people';
import { containedMediaRect, flyPlazaMedia, mediaRatio, type PlazaMotionSource } from '../../lib/plazaMotion';
import type { Account } from '../../lib/account';
import type { Asset, GalleryComment } from '../../lib/types';
import { notify } from '../../composables/ui';
import {
  activeMedia, currentTime, duration, isMuted, isPlaying, play, seek,
  setVideoExpanded, setVideoInlineHost, toggle, toggleMute, videoInlineHost,
} from '../../composables/player';

const props = withDefaults(defineProps<{
  asset: Asset;
  favorite?: boolean;
  user?: Account | null;
  sourceRect?: DOMRect | null;
  sourceSrc?: string;
  closing?: boolean;
  /** Where the back button sends the reader; the plaza and a profile differ. */
  backLabel?: string;
}>(), {
  favorite: false,
  user: null,
  sourceRect: null,
  sourceSrc: '',
  closing: false,
  backLabel: '',
});
const emit = defineEmits<{
  close: [];
  favorite: [asset: Asset];
  download: [asset: Asset];
  share: [asset: Asset];
  report: [asset: Asset];
  edit: [asset: Asset];
  login: [];
  tag: [tag: string];
}>();

const articleRef = ref<HTMLElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);
const stageImageRef = ref<HTMLImageElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const commentsRef = ref<HTMLElement | null>(null);
const imageLoaded = ref(false);
const imageFailed = ref(false);
const frameIndex = ref(0);
const promptExpanded = ref(false);
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');
let copyTimer: number | undefined;
const lightbox = ref(false);
const moreOpen = ref(false);
const comments = ref<GalleryComment[]>([]);
const commentTotal = ref(0);
const commentsNext = ref<number | null>(null);
const commentsLoading = ref(false);
const commentsError = ref('');
const commentDraft = ref('');
const commentBusy = ref(false);
const commentBox = ref<HTMLTextAreaElement | null>(null);
const mentionMenu = ref<{ onKey: (event: KeyboardEvent) => boolean } | null>(null);
const mentionOpen = ref(false);
const mentionPeople = ref<ShareUser[]>([]);
const mentionLoading = ref(false);
const mentionError = ref('');
const mentionIdle = ref(false);
let mentionToken: MentionToken | null = null;
let mentionTimer: number | undefined;
let mentionController: AbortController | null = null;
let commentsController: AbortController | null = null;

function mentionParts(body: string) {
  return splitMentions(body);
}

const title = computed(() => galleryTitle(props.asset));
const kindLabel = computed(() => galleryKindLabel(props.asset.kind));
const publishedAt = computed(() => galleryPublishedAt(props.asset.createdAt));
const authorName = computed(() => props.asset.author?.name || t('Olai 社区'));
const userName = computed(() => {
  const user = props.user;
  if (!user) return '';
  return (user.name || '').trim() || user.email.split('@')[0] || t('Olai 用户');
});
const albumFrames = computed(() => {
  if (props.asset.kind !== 'image') return [] as { thumb: string; full: string }[];
  const extras = (props.asset.images ?? []).filter(image => image.url || image.thumbnail);
  if (!extras.length) return [];
  return [
    { thumb: props.asset.thumbnail || props.asset.url || '', full: props.asset.url || props.asset.thumbnail || '' },
    ...extras.map(image => ({
      thumb: image.thumbnail || image.url || '',
      full: image.url || image.thumbnail || '',
    })),
  ];
});
const shownFrame = computed(() => {
  const frames = albumFrames.value;
  if (frames.length < 2) return undefined;
  return frames[Math.min(frameIndex.value, frames.length - 1)];
});
const imageAlt = computed(() => {
  const frames = albumFrames.value;
  if (frames.length < 2) return title.value;
  return t('第 {index} 张，共 {n} 张', { index: Math.min(frameIndex.value, frames.length - 1) + 1, n: frames.length });
});
const thumbSrc = computed(() => {
  const asset = props.asset;
  if (asset.kind === 'music') return asset.coverThumbnail || asset.coverUrl || '';
  if (shownFrame.value) return shownFrame.value.thumb;
  return asset.thumbnail || '';
});
const fullSrc = computed(() => {
  const asset = props.asset;
  if (asset.kind === 'music') return asset.coverUrl || '';
  if (asset.kind === 'video') return asset.coverUrl || asset.coverThumbnail || '';
  if (shownFrame.value) return shownFrame.value.full;
  return asset.url || asset.thumbnail || '';
});
const ratio = computed(() => {
  if (props.asset.kind !== 'image') return 1;
  return mediaRatio(props.asset.imageWidth, props.asset.imageHeight);
});
const promptLong = computed(() => (props.asset.prompt || '').length > 260);
const parameters = computed(() => galleryParameters(props.asset));
const playing = computed(() => activeMedia.value?.id === props.asset.id && isPlaying.value);
const videoHostRef = ref<HTMLElement | null>(null);
const videoActive = computed(() => activeMedia.value?.id === props.asset.id && activeMedia.value?.kind === 'video');
const videoProgress = computed(() => {
  if (!duration.value) return 0;
  return Math.min(100, Math.max(0, (currentTime.value / duration.value) * 100));
});

function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function syncVideoHost() {
  if (props.asset.kind !== 'video' || !props.asset.url || !videoHostRef.value) {
    if (videoInlineHost.value?.mediaId === props.asset.id) setVideoInlineHost(null);
    return;
  }
  setVideoInlineHost({ mediaId: props.asset.id, host: videoHostRef.value });
}

function playVideo() {
  const asset = props.asset;
  if (!asset.url) return;
  if (activeMedia.value?.id === asset.id) { toggle(); return; }
  play({
    id: asset.id,
    kind: 'video',
    src: asset.url,
    title: title.value,
    prompt: asset.prompt,
    coverUrl: asset.coverUrl,
  });
}

function openTheater() {
  if (!videoActive.value) playVideo();
  setVideoExpanded(true);
}

const canComment = computed(() => !commentBusy.value && commentDraft.value.trim().length > 0 && commentDraft.value.trim().length <= 500);

function compactCount(value: number | undefined): string {
  if (!value || !Number.isFinite(value)) return '0';
  try { return new Intl.NumberFormat(intlLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value); }
  catch { return String(Math.round(value)); }
}
function relativeTime(timestamp: number): string {
  const then = Number(timestamp);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return t('刚刚');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{n} 分钟前', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('{n} 小时前', { n: hours });
  const days = Math.round(hours / 24);
  if (days < 7) return t('{n} 天前', { n: days });
  return new Date(then).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' });
}

async function loadComments(offset = 0, append = false) {
  commentsController?.abort();
  const controller = new AbortController();
  commentsController = controller;
  commentsLoading.value = true;
  commentsError.value = '';
  try {
    const page: GalleryCommentsPage = await getGalleryComments(props.asset.id, offset, 20, controller.signal);
    if (controller.signal.aborted) return;
    if (append) {
      // Posting a comment shifts the server's offset pages; skip anything the
      // next page repeats instead of rendering it twice.
      const seen = new Set(comments.value.map(comment => comment.id));
      comments.value = [...comments.value, ...page.comments.filter(comment => !seen.has(comment.id))];
    } else {
      comments.value = page.comments;
    }
    commentTotal.value = page.total;
    commentsNext.value = page.nextOffset;
  } catch (failure) {
    if (controller.signal.aborted) return;
    commentsError.value = failure instanceof Error ? t(failure.message) : t('评论加载失败，请稍后重试。');
  } finally {
    if (commentsController === controller) commentsLoading.value = false;
  }
}

/** Enter or Escape pressed while an IME is composing belongs to the IME. */
function compositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
function onComposerEnter(event: KeyboardEvent) {
  if (compositionKey(event)) return;
  // Enter picks the highlighted person while the list is open.
  if (mentionMenu.value?.onKey(event)) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  void submitComment();
}

function onCommentKey(event: KeyboardEvent) {
  if (compositionKey(event)) return;
  if (event.key === 'Escape' && mentionOpen.value) {
    event.preventDefault();
    event.stopPropagation();
    closeMention();
    return;
  }
  if (event.key !== 'Enter' && mentionMenu.value?.onKey(event)) event.preventDefault();
}

function onCommentInput(event: Event) {
  const area = event.target as HTMLTextAreaElement;
  refreshMention(area.value, area.selectionStart ?? area.value.length);
}

function refreshMention(value: string, caret: number) {
  window.clearTimeout(mentionTimer);
  const token = mentionTokenAtCaret(value, caret);
  mentionToken = token;
  if (!token) {
    closeMention();
    return;
  }
  mentionOpen.value = true;
  mentionError.value = '';
  const query = token.query;
  if (!query) {
    mentionController?.abort();
    mentionPeople.value = mentionGuess();
    mentionLoading.value = false;
    mentionIdle.value = true;
    return;
  }
  mentionIdle.value = false;
  mentionPeople.value = [];
  mentionLoading.value = true;
  mentionTimer = window.setTimeout(() => { void runMentionSearch(query); }, 200);
}

async function runMentionSearch(query: string) {
  mentionController?.abort();
  const controller = new AbortController();
  mentionController = controller;
  try {
    const result = await searchUsers(query, controller.signal, 'mention');
    if (controller.signal.aborted || mentionToken?.query !== query) return;
    mentionPeople.value = result.users.slice(0, 8);
    mentionError.value = '';
  } catch (cause) {
    if (controller.signal.aborted) return;
    mentionPeople.value = [];
    mentionError.value = cause instanceof Error ? cause.message : t('搜索暂不可用，请稍后重试。');
  } finally {
    if (!controller.signal.aborted) mentionLoading.value = false;
  }
}

function mentionGuess(): ShareUser[] {
  const author = props.asset.author;
  if (!author?.id || props.asset.owner) return [];
  return [{ id: author.id, name: author.name || author.id, avatar: author.avatar || '' }];
}

function pickMention(person: ShareUser) {
  const token = mentionToken;
  if (!token) return;
  const next = applyMention(commentDraft.value, token, person.id, 500);
  commentDraft.value = next.value;
  closeMention();
  void nextTick(() => {
    const area = commentBox.value;
    area?.focus();
    area?.setSelectionRange(next.caret, next.caret);
  });
}

function closeMention() {
  window.clearTimeout(mentionTimer);
  mentionController?.abort();
  mentionOpen.value = false;
  mentionPeople.value = [];
  mentionLoading.value = false;
  mentionError.value = '';
  mentionIdle.value = false;
  mentionToken = null;
}

/** Blur also fires when the reader clicks a row; the click lands first. */
function closeMentionSoon() {
  window.setTimeout(closeMention, 120);
}

async function submitComment() {
  if (!props.user || !canComment.value) return;
  commentBusy.value = true;
  const body = commentDraft.value.trim();
  try {
    const result = await postGalleryComment(props.asset.id, body);
    comments.value = [result.comment, ...comments.value];
    commentTotal.value = result.total;
    // The new comment is now first on the server, so every later page starts
    // one row further down.
    if (commentsNext.value !== null) commentsNext.value += 1;
    commentDraft.value = '';
    closeMention();
    notify(t('评论已发布。'));
    await nextTick();
    scrollToComments();
  } catch (failure) {
    const status = (failure as { status?: number })?.status;
    if (status === 401) notify(t('登录状态已失效，请重新登录。'));
    else notify(failure instanceof Error ? t(failure.message) : t('评论发布失败，请稍后重试。'));
  } finally {
    commentBusy.value = false;
  }
}

function scrollToComments() {
  commentsRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Async clipboard first; browsers that deny it can still copy via a selection. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fall through to the selection-based fallback. */ }
  const active = document.activeElement as HTMLElement | null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  textarea.remove();
  active?.focus?.({ preventScroll: true });
  return copied;
}

async function copyPrompt() {
  window.clearTimeout(copyTimer);
  copyState.value = (await writeClipboard(props.asset.prompt || '')) ? 'copied' : 'failed';
  copyTimer = window.setTimeout(() => { copyState.value = 'idle'; }, 2000);
}

function toggleMusic() {
  const asset = props.asset;
  if (!asset.url) return;
  if (activeMedia.value?.id === asset.id) { toggle(); return; }
  play({
    id: asset.id,
    kind: 'audio',
    src: asset.url,
    title: title.value,
    prompt: asset.prompt,
    lrc: asset.lrc,
    lrcSource: asset.lrcSource,
    coverUrl: asset.coverUrl,
    lyrics: asset.lyrics,
    song: asset.song,
  });
}

function requestClose() {
  emit('close');
}
function toggleMore(event: MouseEvent) {
  event.stopPropagation();
  moreOpen.value = !moreOpen.value;
}
function closeMore() { moreOpen.value = false; }
function moreAction(action: 'download' | 'share' | 'report' | 'edit') {
  moreOpen.value = false;
  if (action === 'download') emit('download', props.asset);
  else if (action === 'share') emit('share', props.asset);
  else if (action === 'edit') emit('edit', props.asset);
  else emit('report', props.asset);
}

function selectFrame(index: number) {
  if (index === frameIndex.value || index < 0 || index >= albumFrames.value.length) return;
  frameIndex.value = index;
  imageLoaded.value = false;
  imageFailed.value = false;
}
function motionTarget(): DOMRect | null {
  const stage = stageRef.value;
  if (!stage) return null;
  if (props.asset.kind === 'image') {
    const frame = stage.querySelector<HTMLElement>('.plaza-detail-frame');
    return containedMediaRect(frame ?? stage, ratio.value);
  }
  if (props.asset.kind === 'video') {
    return stage.querySelector('video')?.getBoundingClientRect() ?? stage.getBoundingClientRect();
  }
  return stage.querySelector('.plaza-detail-cover')?.getBoundingClientRect() ?? stage.getBoundingClientRect();
}

/** The card-sized picture currently in the stage, used to fly home on close. */
function captureMedia(): PlazaMotionSource | null {
  const rect = motionTarget();
  const src = fullSrc.value || thumbSrc.value;
  if (!rect || !src) return null;
  return { src, rect, radius: props.asset.kind === 'image' ? '12px' : '18px' };
}
defineExpose({ captureMedia });

function onKeydown(event: KeyboardEvent) {
  // Escape also cancels IME candidates; keyboard handling must leave it alone.
  if (compositionKey(event)) return;
  if (event.key !== 'Escape') return;
  if (lightbox.value) { event.preventDefault(); lightbox.value = false; return; }
  if (moreOpen.value) { event.preventDefault(); moreOpen.value = false; return; }
  event.preventDefault();
  requestClose();
}
function onDocumentClick() { closeMore(); }

watch(() => props.asset.id, async () => {
  frameIndex.value = 0;
  imageLoaded.value = false;
  imageFailed.value = false;
  promptExpanded.value = false;
  copyState.value = 'idle';
  lightbox.value = false;
  moreOpen.value = false;
  comments.value = [];
  commentTotal.value = 0;
  commentsNext.value = null;
  commentDraft.value = '';
  if (videoInlineHost.value?.mediaId) setVideoInlineHost(null);
  closeMention();
  void loadComments(0);
  await nextTick();
  syncVideoHost();
});
watch(videoHostRef, () => { syncVideoHost(); });
watch(moreOpen, open => {
  if (open) window.setTimeout(() => document.addEventListener('click', onDocumentClick), 0);
  else document.removeEventListener('click', onDocumentClick);
});

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  void loadComments(0);
  await nextTick();
  syncVideoHost();
  // Move keyboard focus into the floating panel; preventScroll keeps the feed
  // exactly where the reader left it.
  articleRef.value?.focus({ preventScroll: true });
  if (props.sourceRect && props.sourceSrc) {
    const target = motionTarget();
    if (target) {
      void flyPlazaMedia(
        { src: props.sourceSrc, rect: props.sourceRect, radius: '14px' },
        { rect: target, radius: '12px' },
        520,
      );
    }
  }
});
onBeforeUnmount(() => {
  commentsController?.abort();
  closeMention();
  window.clearTimeout(copyTimer);
  document.removeEventListener('click', onDocumentClick);
  window.removeEventListener('keydown', onKeydown);
  if (videoInlineHost.value?.mediaId === props.asset.id) setVideoInlineHost(null);
  if (activeMedia.value?.id === props.asset.id && activeMedia.value?.kind === 'video') {
    // Keep audio playing across detail closes; only release this detail's video session.
    setVideoExpanded(false);
  }
});
</script>
