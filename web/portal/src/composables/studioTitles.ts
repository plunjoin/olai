// AI titles for conversations and works. Split out because both the chat
// module and the generation module call them.
import { generateTitle, leakedTitle } from '../lib/titles';
import type { Asset } from '../lib/types';
import { assets, conversations, saveAsset, saveConversation, titleRequests } from './studioState';

/**
 * Replace a truncated prompt seed with a short title from the default chat
 * model. The seed check keeps a manual rename authoritative even when the
 * request finishes late.
 */
export async function autoTitleConversation(id: string, seed: string, text: string, reply = '') {
  if (!seed || titleRequests.has(id)) return;
  titleRequests.add(id);
  try {
    const title = await generateTitle('conversation', text, reply);
    if (!title) return;
    const current = conversations.value.find(item => item.id === id);
    if (!current || current.title !== seed) return;
    saveConversation({ ...current, title });
  } finally {
    titleRequests.delete(id);
  }
}

/**
 * Name a work with the default chat model so the library does not show a
 * truncated prompt. An explicit or user-edited title always wins.
 * Pass `replace` to overwrite one known-bad title, and only while it is unchanged.
 */
export async function autoTitleWork(asset: Asset, replace?: string) {
  if (titleRequests.has(asset.id)) return;
  titleRequests.add(asset.id);
  try {
    const title = await generateTitle('work', asset.prompt);
    const current = assets.value.find(item => item.id === asset.id);
    if (!current || current.prompt !== asset.prompt) return;
    const existing = current.title?.trim() || '';
    if (replace !== undefined) {
      if (existing !== replace.trim()) return;
    } else if (existing && !leakedTitle(existing)) {
      return;
    }
    if (!title) {
      // A stored echo is not a name. Drop it so the card falls back to the song
      // title or the prompt, and so the next visit does not ask again.
      if (replace !== undefined && leakedTitle(existing)) {
        const next = { ...current };
        delete next.title;
        await saveAsset(next);
      }
      return;
    }
    await saveAsset({ ...current, title });
  } finally {
    titleRequests.delete(asset.id);
  }
}

/** Replace a stored instruction echo, or drop it when the work already has a name. */
export function repairLeakedWorkTitle(asset: Asset) {
  const leaked = asset.title?.trim() || '';
  if (!leakedTitle(leaked)) return;
  if ((asset.kind === 'music' && asset.song?.title?.trim()) || !asset.prompt?.trim()) {
    const current = assets.value.find(item => item.id === asset.id);
    if (!current || !leakedTitle(current.title)) return;
    const next = { ...current };
    delete next.title;
    void saveAsset(next);
    return;
  }
  void autoTitleWork(asset, leaked);
}
