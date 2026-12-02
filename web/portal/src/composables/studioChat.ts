import type { Conversation, ConversationKind, MediaKind, Message } from '../lib/types';
import { chat } from '../lib/api';
import { put, remove } from '../lib/storage';
import { extractMemories } from '../lib/memory';
import { t } from '../lib/i18n';
import { uid } from './ui';
import { confirmAction } from './dialog';
import {
  account, activeConversation, activeId, chatBusy, chatController, conversations, errorText,
  memoryState, modelSelection, persistError, saveConversation, settings, status,
} from './studioState';
import { autoTitleConversation } from './studioTitles';
import { notify } from './ui';

export function newConversation(kind: ConversationKind = 'chat') {
  if (chatController.value) { notify(t('请先停止当前回答，再创建会话。')); return ''; }
  // Reuse an existing blank record of the same kind instead of stacking duplicates.
  const empty = conversations.value.find(item => (item.messages?.length || 0) === 0 && (item.kind || 'chat') === kind);
  const conversation: Conversation = empty || { id: uid(), title: t('新的灵感'), kind, createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  if (!empty) saveConversation(conversation);
  activeId.value = conversation.id;
  try { localStorage.setItem('olai.active', conversation.id); } catch { /* Session still works in memory. */ }
  return conversation.id;
}

/** The creation mode a saved conversation belongs to. Legacy chats have no `kind`. */
export function conversationKind(conversation?: Conversation | null): MediaKind | null {
  if (!conversation) return null;
  if (conversation.kind === 'image' || conversation.kind === 'video' || conversation.kind === 'music') return conversation.kind;
  if (conversation.kind === 'chat') return null;
  const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
  for (let index = messages.length - 1; index >= 0; index--) {
    const kind = messages[index]?.kind;
    if (kind === 'image' || kind === 'video' || kind === 'music') return kind;
  }
  return null;
}

function rememberConversation(conversation: Conversation, persist = true) {
  saveConversation(conversation, persist);
}

/**
 * Reuse the active conversation when it is empty or already on the same mode;
 * otherwise start a new record so chat and media threads never mix.
 */
export function prepareConversation(kind: ConversationKind, titleSeed = ''): Conversation {
  const now = Date.now();
  const active = conversations.value.find(item => item.id === activeId.value);
  const activeKind = active ? (active.kind || 'chat') : null;
  let conversation = active;
  let changed = false;
  if (!conversation || ((conversation.messages?.length || 0) > 0 && activeKind !== kind)) {
    // Reuse a blank record of this kind so abandoned "new" screens leave one entry, not many.
    conversation = conversations.value.find(item => (item.messages?.length || 0) === 0 && (item.kind || 'chat') === kind) || {
      id: uid(),
      title: titleSeed.trim().slice(0, 26) || t('新的灵感'),
      kind,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    changed = true;
  } else if (conversation.kind !== kind) {
    conversation = { ...conversation, kind };
    changed = true;
  }
  activeId.value = conversation.id;
  try { localStorage.setItem('olai.active', conversation.id); } catch { /* Session still works in memory. */ }
  if (changed) rememberConversation(conversation, false);
  return conversation;
}

/** Record a media creation request as a normal conversation entry. */
export function startCreation(kind: MediaKind, text: string, images: { url: string; name: string }[], files: string[]) {
  const now = Date.now();
  const requestId = uid();
  const conversation = prepareConversation(kind, text);
  const previous = Array.isArray(conversation.messages) ? conversation.messages : [];
  const first = previous.length === 0;
  const message: Message = { id: uid(), role: 'user', content: text, kind, requestId, images, files, createdAt: now };
  const next: Conversation = {
    ...conversation,
    kind,
    title: first ? (text.trim().slice(0, 26) || t('新的灵感')) : conversation.title,
    updatedAt: now,
    messages: [...previous, message],
  };
  saveConversation(next);
  // The request text is only a seed; ask the default model for a real title.
  if (first) void autoTitleConversation(next.id, next.title, text);
  return { conversation: next, requestId };
}

export function openConversation(id: string) {
  activeId.value = id;
  try { localStorage.setItem('olai.active', id); } catch { /* Session still works in memory. */ }
}

export async function renameConversation(conversation: Conversation, title: string) {
  if (!title.trim()) return;
  saveConversation({ ...conversation, title: title.trim().slice(0, 100), updatedAt: Date.now() });
}

export async function deleteConversation(conversation: Conversation) {
  if (chatController.value || chatBusy.value) { notify(t('请先停止回答，再删除会话。')); return; }
  if (!await confirmAction(t('删除这段会话？'), t('「{title}」和其中的消息将从{target}删除，此操作无法撤销。', { title: conversation.title, target: account.value.user ? t('你的账号') : t('此浏览器') }))) return;
  try {
    await remove('conversations', conversation.id);
    conversations.value = conversations.value.filter(item => item.id !== conversation.id);
    if (activeId.value === conversation.id) activeId.value = conversations.value[0]?.id || '';
    notify(t('会话已删除'));
  } catch (error) { persistError(error); }
}

export async function sendMessage(text: string, retryId?: string) {
  if (chatController.value || !status.value.ready) {
    if (!status.value.ready) notify(t('创作服务尚未就绪，请联系服务提供方。'));
    return;
  }
  const now = Date.now();
  let conversation = activeConversation.value;
  if (retryId) {
    if (!conversation || conversationKind(conversation) !== null) return;
  } else {
    conversation = prepareConversation('chat', text);
  }
  let history = [...conversation.messages];
  if (retryId) {
    const index = history.findIndex(message => message.id === retryId);
    if (index < 0) return;
    history = history.slice(0, index);
  } else {
    history.push({ id: uid(), role: 'user', content: text, createdAt: now });
  }
  const assistant = { id: uid(), role: 'assistant' as const, content: '', createdAt: now };
  let running: Conversation = {
    ...conversation,
    kind: 'chat',
    title: conversation.messages.length ? conversation.title : (text.slice(0, 26) || conversation.title),
    updatedAt: now,
    messages: [...history, assistant],
  };
  // Only the first exchange seeds a title; later messages keep it.
  const autoTitleSeed = !retryId && conversation.messages.length === 0 ? running.title : '';
  const controller = new AbortController();
  chatController.value = controller;
  chatBusy.value = true;
  saveConversation(running);
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const send = (presetId?: string) => chat(
      history, settings.value.temperature, controller.signal,
      delta => {
        assistant.content += delta;
        running = { ...running, updatedAt: Date.now(), messages: [...history, { ...assistant }] };
        saveConversation(running, false);
        if (!saveTimer) saveTimer = setTimeout(() => { void put('conversations', running).catch(persistError); saveTimer = undefined; }, 500);
      },
      modelSelection.value.chat || undefined, presetId,
    );
    try {
      await send(running.presetId);
    } catch (error) {
      const err = error as Error & { status?: number };
      if (running.presetId && err.status === 400 && err.message === '所选预设不可用，已改用默认角色。') {
        running = { ...running, presetId: undefined };
        saveConversation(running);
        assistant.content = '';
        notify(t('所选角色已失效，已改用默认角色。'));
        await send(undefined);
      } else {
        throw error;
      }
    }
    if (!assistant.content.trim()) throw new Error(t('暂未收到回答，请重新尝试。'));
    if (account.value.user && memoryState.value.enabled && memoryState.value.autoCapture) {
      const recent: Pick<Message, 'role' | 'content' | 'error'>[] = [
        ...history.slice(-4).map(({ role, content, error }) => ({ role, content, error })),
        { role: 'assistant', content: assistant.content },
      ];
      const turns = recent.filter(message => message.content && !message.error).map(({ role, content }) => ({ role, content }));
      void extractMemories(turns).then(items => {
        if (items.length) memoryState.value = { ...memoryState.value, memories: [...memoryState.value.memories, ...items] };
      }).catch(() => { /* Automatic capture is best-effort and never interrupts chat. */ });
    }
  } catch (error) {
    running = { ...running, messages: [...history, { ...assistant, ...(controller.signal.aborted ? { interrupted: true } : { error: errorText(error) }) }] };
  } finally {
    clearTimeout(saveTimer);
    saveConversation(running);
    chatController.value = null;
    chatBusy.value = false;
    // Summarize the first exchange now that the reply (or its error) is known.
    if (autoTitleSeed) void autoTitleConversation(running.id, autoTitleSeed, text, assistant.content);
  }
}

export function stopChat() { chatController.value?.abort(); }
