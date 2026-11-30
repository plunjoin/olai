// AI titles for conversations and works. Split out because both the chat
// module and the generation module call them.
import { generateTitle } from '../lib/titles';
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
 */
export async function autoTitleWork(asset: Asset) {
  const title = await generateTitle('work', asset.prompt);
  if (!title) return;
  const current = assets.value.find(item => item.id === asset.id);
  // Only fill a still-untitled work whose prompt has not changed meanwhile.
  if (!current || current.title || current.prompt !== asset.prompt) return;
  await saveAsset({ ...current, title });
}
