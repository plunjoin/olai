<template>
  <div class="plaza-shell messages-shell">
    <PlazaRail :user="me" :short-film="shortFilm" />
    <div class="plaza-main">
      <main class="messages-main">
        <p v-if="loading || (me && !opened)" class="profile-status">{{ t('正在打开消息中心…') }}</p>
        <div v-else-if="!me" class="messages-gate">
          <p>{{ t('登录后可以和创作者私信。') }}</p>
          <RouterLink to="/login?next=%2Fmessages">{{ t('去登录') }}</RouterLink>
        </div>

        <div v-else class="messages-board" :class="{ 'is-notices': tab !== 'direct' }">
          <nav class="messages-nav" :aria-label="t('消息分类')">
            <p>{{ t('消息中心') }}</p>
            <button
              v-for="item in tabs"
              :key="item.id"
              type="button"
              :aria-current="tab === item.id ? 'page' : undefined"
              :class="{ 'is-active': tab === item.id }"
              @click="openTab(item.id)"
            >
              {{ t(item.label) }}
              <em v-if="badge(item.id)">{{ badge(item.id) }}</em>
            </button>
          </nav>

          <template v-if="tab === 'direct'">
          <aside class="messages-list">
            <h2>{{ t('最近消息') }}</h2>
            <MessageInbox
              :conversations="conversations"
              :active="active"
              :empty-label="t('还没有私信。在创作者主页点私信即可开始。')"
              :mine-prefix="t('我：')"
              :aria-label="t('会话列表')"
              :palette="messagePalette"
              @select="openConversation"
            >
              <template #avatar="{ person: who }">
                <AccountAvatar :name="who.name" :avatar="who.avatar" :size="36" />
              </template>
            </MessageInbox>
          </aside>
          <section v-if="active" class="messages-thread">
            <MessageThread
              ref="thread"
              :messages="threadMessages"
              :person="person"
              :person-href="person ? `/u/${person.id}` : ''"
              :empty-label="threadLoading ? t('正在打开消息中心…') : t('还没有消息')"
              :error="threadError"
              :menu="threadMenu"
              :quick-actions="quickActions"
              :format-time="formatTime"
              :picker="true"
              :aria-label="t('私信')"
              :reply-locate-label="t('查看被回复的消息')"
              :palette="messagePalette"
              @menu-select="onMenu"
              @quick-action="onQuick"
            >
              <template #person="{ person: who }">
                <AccountAvatar v-if="who" :name="who.name" :avatar="who.avatar" :size="28" />
              </template>
              <template #avatar="{ person: who, message }">
                <AccountAvatar v-if="who && !message.mine" :name="who.name" :avatar="who.avatar" :size="28" />
              </template>
            </MessageThread>
            <div
              ref="composeRoot"
              class="messages-compose"
              @keydown.capture="onComposerKey"
              @keyup="onComposerCaret"
              @click="onComposerCaret"
              @input="onComposerCaret"
              @focusout="closeMentionSoon"
            >
            <MentionMenu
              ref="mentionMenu"
              :open="mentionOpen"
              :people="mentionPeople"
              :loading="mentionLoading"
              :error="mentionError"
              :idle="mentionIdle"
              @pick="pickMention"
            />
            <MessageComposer
              :key="active"
              ref="composer"
              v-model="draft"
              v-model:reply-to="replyTo"
              :placeholder="t('请输入消息内容')"
              :aria-label="t('私信内容')"
              :send-label="t('发送')"
              :sending-label="t('发送中…')"
              :reply-clear-label="t('取消回复')"
              :reply-locate-label="t('查看被回复的消息')"
              @reply-locate="locateReply"
              :sending="sending"
              :disabled="sending"
              :allow-images="canAttach"
              :maxlength="2000"
              counter
              :palette="messagePalette"
              @submit="submit"
            />
            </div>
          </section>
          <section v-else class="messages-thread">
            <p v-if="threadError" class="profile-notice" role="alert">{{ threadError }}</p>
            <p v-else class="profile-status">{{ t('选择左侧的会话，或从创作者主页发起私信。') }}</p>
          </section>
          </template>

        <section v-else class="messages-notices" :aria-label="t(tabLabel)">
          <p v-if="noticeError" class="profile-notice" role="alert">{{ noticeError }}</p>
          <p v-else-if="!notices.length" class="profile-status">{{ t('还没有这类通知。') }}</p>
          <article v-for="item in notices" :key="item.id" class="notice-row">
            <RouterLink v-if="item.actor?.id" class="notice-actor" :to="`/u/${item.actor.id}`">
              <AccountAvatar :name="item.actor.name" :avatar="item.actor.avatar" :size="36" />
            </RouterLink>
            <div class="notice-copy">
              <p>{{ sentence(item) }}</p>
              <small v-if="item.excerpt">{{ item.excerpt }}</small>
              <span>
                <RouterLink v-if="item.workId" :to="`/?work=${encodeURIComponent(item.workId)}`">{{ item.title || t('查看作品') }}</RouterLink>
                <time v-if="item.createdAt" :datetime="new Date(item.createdAt).toISOString()">{{ formatTime(item.createdAt) }}</time>
              </span>
            </div>
          </article>
        </section>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MessageComposer, MessageInbox, MessageThread, type MessageDraft, type MessagesPalette } from 'familiar-vue/messages';
import AccountAvatar from '../components/AccountAvatar.vue';
import MentionMenu from '../components/MentionMenu.vue';
import PlazaRail from '../components/plaza/PlazaRail.vue';
import { accountRequest, type Account } from '../lib/account';
import { applyMention, mentionTokenAtCaret, type MentionToken } from '../lib/mentions';
import { intlLocale, t } from '../lib/i18n';
import { MEDIA_PATH, uploadMedia } from '../lib/mediaStorage';
import {
  getConversation, getInbox, getNotifications, getPublicProfile, searchUsers, sendMessage,
  type DirectMessage, type InboxItem, type NoticeItem, type NoticeKind, type ShareUser,
} from '../lib/people';

const tabs = [
  { id: 'direct', label: '我的消息' },
  { id: 'reply', label: '回复我的' },
  { id: 'mention', label: '@ 我的' },
  { id: 'like', label: '收到的赞' },
  { id: 'system', label: '系统通知' },
] as const;
type CenterTab = (typeof tabs)[number]['id'];

const messagePalette: MessagesPalette = {
  ink: 'var(--plaza-ink, #1e1c19)',
  slab: '#fff',
  accent: 'var(--plaza-ink, #1e1c19)',
  accentInk: '#fff',
};
const imageMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const route = useRoute();
const router = useRouter();
const me = ref<Account | null>(null);
const shortFilm = ref(false);
const canAttach = ref(false);
const loading = ref(true);
const opened = ref(false);
const threadLoading = ref(false);
const inbox = ref<InboxItem[]>([]);
const directUnread = ref(0);
const messages = ref<DirectMessage[]>([]);
const drafts = ref<Record<string, string>>({});
const replies = ref<Record<string, string>>({});
const replyIds = ref<Record<string, string>>({});
const sending = ref(false);
const threadError = ref('');
const lookedUp = ref<Record<string, InboxItem['with']>>({});
const notices = ref<NoticeItem[]>([]);
const noticeError = ref('');
const noticeUnread = ref<Record<NoticeKind, number>>({ reply: 0, mention: 0, like: 0, system: 0 });
const composer = ref<{ clear: () => void } | null>(null);
const composeRoot = ref<HTMLElement | null>(null);
const mentionMenu = ref<{ onKey: (event: KeyboardEvent) => boolean } | null>(null);
const mentionOpen = ref(false);
const mentionPeople = ref<ShareUser[]>([]);
const mentionLoading = ref(false);
const mentionError = ref('');
const mentionIdle = ref(false);
let mentionToken: MentionToken | null = null;
let mentionTimer: number | undefined;
let mentionController: AbortController | null = null;
const thread = ref<{ locate: (id: string) => void; revealLatest: () => void } | null>(null);
let noticeToken = 0;

const tab = computed<CenterTab>(() => {
  const value = String(route.query.tab || '');
  return tabs.some(item => item.id === value) ? value as CenterTab : 'direct';
});
const tabLabel = computed(() => tabs.find(item => item.id === tab.value)?.label || '消息中心');
const active = computed(() => String(route.params.handle || ''));
const conversations = computed(() => inbox.value.map(item => ({
  ...item,
  last: item.last === '［图片］' ? t('［图片］') : item.last,
})));
const person = computed(() => inbox.value.find(item => item.with.id === active.value)?.with ?? lookedUp.value[active.value] ?? null);
const threadMessages = computed(() => messages.value.map(message => ({
  ...message,
  images: message.images?.map(image => ({ url: image.url, alt: t('图片') })),
})));
const threadMenu = computed(() => [{ id: 'copy', label: t('复制') }]);
const quickActions = computed(() => [
  { id: 'more', label: t('更多'), icon: 'more' as const, opensMenu: true },
  { id: 'reply', label: t('回复这条'), icon: 'reply' as const },
]);
const draft = computed({
  get: () => drafts.value[active.value] ?? '',
  set: (value: string) => {
    if (!active.value) return;
    drafts.value = { ...drafts.value, [active.value]: value };
  },
});
const replyTo = computed({
  get: () => replies.value[active.value] ?? '',
  set: (value: string) => {
    if (!active.value) return;
    replies.value = { ...replies.value, [active.value]: value };
  },
});

function formatTime(value: number) {
  if (!value) return '';
  try {
    return new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(value);
  } catch {
    return '';
  }
}

function badge(id: CenterTab) {
  const count = id === 'direct' ? directUnread.value : noticeUnread.value[id];
  if (!count) return '';
  return count > 99 ? '99+' : String(count);
}

function sentence(item: NoticeItem) {
  const name = item.actor?.name || t('有人');
  if (item.kind === 'reply') return t('{name} 评论了你的作品', { name });
  // A mention with no work arrived in a private message, not under a work.
  if (item.kind === 'mention' && !item.workId) return t('{name} 在私信里提到了你', { name });
  if (item.kind === 'mention') return t('{name} 在评论里提到了你', { name });
  if (item.kind === 'like') return t('{name} 收藏了你的作品', { name });
  return item.title || item.excerpt || t('系统通知');
}

function openTab(id: CenterTab) {
  const query = { ...route.query };
  if (id === 'direct') delete query.tab;
  else query.tab = id;
  void router.replace({ query });
}

function openConversation(id: string) {
  if (!id || id === active.value) return;
  void router.push({ name: 'messages', params: { handle: id } });
}

async function loadInbox() {
  const result = await getInbox();
  inbox.value = result.conversations || [];
  directUnread.value = result.unread || 0;
}

async function loadNoticeCounts() {
  const token = ++noticeToken;
  try {
    const unread = (await getNotifications()).unread;
    if (token !== noticeToken) return;
    noticeUnread.value = unread;
  } catch { /* 角标失败时保留上一次的数字。 */ }
}

async function loadNotices(kind: NoticeKind) {
  const token = ++noticeToken;
  noticeError.value = '';
  try {
    const result = await getNotifications(kind);
    if (token !== noticeToken) return;
    notices.value = result.notifications;
    noticeUnread.value = { ...result.unread, [kind]: 0 };
  } catch (cause) {
    if (token !== noticeToken) return;
    notices.value = [];
    noticeError.value = cause instanceof Error ? cause.message : t('通知暂不可用，请稍后重试。');
  } finally {
    if (token === noticeToken) opened.value = true;
  }
}

async function loadThread() {
  const handle = active.value;
  threadError.value = '';
  messages.value = [];
  if (!handle) {
    try {
      await loadInbox();
    } catch (cause) {
      threadError.value = cause instanceof Error ? cause.message : t('私信暂不可用，请稍后重试。');
    } finally {
      opened.value = true;
    }
    return;
  }
  threadLoading.value = true;
  try {
    const loaded = (await getConversation(handle)).messages || [];
    await loadInbox();
    if (handle !== active.value) return;
    messages.value = loaded;
    if (!inbox.value.some(item => item.with.id === handle) && !lookedUp.value[handle]) {
      const profile = (await getPublicProfile(handle)).profile;
      lookedUp.value = { ...lookedUp.value, [handle]: { id: profile.id, name: profile.name, avatar: profile.avatar } };
    }
  } catch (cause) {
    if (handle !== active.value) return;
    messages.value = [];
    threadError.value = cause instanceof Error ? cause.message : t('私信暂不可用，请稍后重试。');
  } finally {
    if (handle === active.value) {
      threadLoading.value = false;
      opened.value = true;
      await nextTick();
      thread.value?.revealLatest();
    }
  }
}

async function uploadedImages(images: MessageDraft['images']) {
  const out: { url: string }[] = [];
  for (const image of images) {
    if (image.url.startsWith('blob:')) {
      const response = await fetch(image.url);
      if (!response.ok) throw new Error(t('图片无效，请重新选择后再发送。'));
      const blob = await response.blob();
      if (!imageMimes.has(blob.type)) throw new Error(t('图片无效，请重新选择后再发送。'));
      out.push({ url: await uploadMedia(blob, `msg-${Date.now().toString(36)}-${out.length}`, me.value?.id || null) });
    } else if (MEDIA_PATH.test(image.url)) {
      out.push({ url: image.url });
    } else {
      throw new Error(t('图片无效，请重新选择后再发送。'));
    }
  }
  return out;
}

async function submit(draftMessage: MessageDraft) {
  const handle = active.value;
  if (sending.value || !handle || (!draftMessage.body && !draftMessage.images.length)) return;
  sending.value = true;
  threadError.value = '';
  try {
    const images = await uploadedImages(draftMessage.images);
    const result = await sendMessage(handle, draftMessage.body, images, draftMessage.replyTo, replyIds.value[handle]);
    if (active.value === handle) {
      messages.value = result.messages || [];
      composer.value?.clear();
      closeMention();
      thread.value?.revealLatest();
    }
    const next = { ...drafts.value };
    delete next[handle];
    drafts.value = next;
    const nextReply = { ...replies.value };
    delete nextReply[handle];
    replies.value = nextReply;
    const nextReplyId = { ...replyIds.value };
    delete nextReplyId[handle];
    replyIds.value = nextReplyId;
    await loadInbox();
  } catch (cause) {
    if (active.value === handle) threadError.value = cause instanceof Error ? cause.message : t('私信暂不可用，请稍后重试。');
  } finally {
    sending.value = false;
  }
}

function onMenu(event: { id: string; item: { id: string } }) {
  if (event.item.id !== 'copy') return;
  const message = messages.value.find(item => item.id === event.id);
  if (message?.body) void navigator.clipboard?.writeText(message.body);
}

function onQuick(event: { id: string; action: { id: string } }) {
  if (event.action.id !== 'reply' || !active.value) return;
  const message = messages.value.find(item => item.id === event.id);
  const quote = message?.body?.replace(/\s+/g, ' ').trim()
    || (message?.images?.length ? t('［图片］') : '');
  if (!quote || !message) return;
  replies.value = { ...replies.value, [active.value]: quote.slice(0, 80) };
  replyIds.value = { ...replyIds.value, [active.value]: message.id };
}

function composerArea(): HTMLTextAreaElement | null {
  // The composer only exposes clear(). The box is the textarea inside this column.
  return composeRoot.value?.querySelector('textarea') ?? null;
}

function onComposerCaret(event: Event) {
  const area = composerArea();
  // A click on the list also bubbles here. Reading the box then would reopen
  // the menu with the handle that was just inserted.
  if (!area || event.target !== area) return;
  refreshMention(area.value, area.selectionStart ?? area.value.length);
}

function onComposerKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape' && mentionOpen.value) {
    event.preventDefault();
    event.stopPropagation();
    closeMention();
    return;
  }
  if (!mentionMenu.value?.onKey(event)) return;
  event.preventDefault();
  event.stopPropagation();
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
  // With nothing typed yet, the other person in this conversation is the guess.
  if (!query) {
    mentionController?.abort();
    mentionPeople.value = person.value ? [person.value] : [];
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

function pickMention(who: ShareUser) {
  const token = mentionToken;
  const handle = active.value;
  if (!token || !handle) return;
  const next = applyMention(drafts.value[handle] ?? '', token, who.id, 2000);
  drafts.value = { ...drafts.value, [handle]: next.value };
  closeMention();
  void nextTick(() => {
    const area = composerArea();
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

function closeMentionSoon(event: FocusEvent) {
  const next = event.relatedTarget;
  if (next instanceof Node && (event.currentTarget as HTMLElement | null)?.contains(next)) return;
  window.setTimeout(closeMention, 120);
}

function locateReply() {
  const id = replyIds.value[active.value];
  if (id) thread.value?.locate(id);
}

watch(active, () => closeMention());

watch([active, tab, loading], () => {
  if (!me.value || loading.value) return;
  if (tab.value === 'direct') {
    void loadThread();
    void loadNoticeCounts();
  } else void loadNotices(tab.value);
});

onMounted(async () => {
  try {
    const state = await accountRequest('me');
    me.value = state.user;
    shortFilm.value = Boolean(state.shortFilm);
    canAttach.value = state.mediaStorage === 'oss';
  } catch { /* 未登录时只显示登录提示。 */ }
  finally { loading.value = false; }
});
onBeforeUnmount(closeMention);
</script>
