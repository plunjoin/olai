/** An @handle the way the server reads one.
 *
 *  The handle is 3 to 20 letters, digits and single hyphens. It is not part of
 *  an email, and a word that merely contains @ is not one. The same rules live
 *  in internal/gallery/notify.go; a mention only notifies when both agree.
 */
const HANDLE = '[A-Za-z0-9][A-Za-z0-9-]{1,18}[A-Za-z0-9]';
const mentionPattern = new RegExp(`(?:^|[^A-Za-z0-9])@(${HANDLE})(?![A-Za-z0-9-])`, 'g');

export interface MentionPart { text: string; handle?: string }

/** The @ the caret is inside, or null when the caret is not writing one. */
export interface MentionToken { start: number; end: number; query: string }

/** Split a comment or a message into plain runs and @handles. */
export function splitMentions(body: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let cursor = 0;
  for (const match of body.matchAll(mentionPattern)) {
    const handle = match[1];
    const at = (match.index ?? 0) + match[0].length - handle.length - 1;
    if (!mentionable(handle) || at < cursor) continue;
    if (at > cursor) parts.push({ text: body.slice(cursor, at) });
    parts.push({ text: `@${handle}`, handle: handle.toLowerCase() });
    cursor = at + handle.length + 1;
  }
  if (cursor < body.length) parts.push({ text: body.slice(cursor) });
  if (!parts.length) parts.push({ text: body });
  return parts;
}

/** What the reader is typing after @, measured from the caret. */
export function mentionTokenAtCaret(value: string, caret: number): MentionToken | null {
  const upto = Math.max(0, Math.min(caret, value.length));
  const before = value.slice(0, upto);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && /[A-Za-z0-9]/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  // A space, or anything a handle cannot hold, means the @ was a word.
  if (!/^[A-Za-z0-9-]{0,20}$/.test(query)) return null;
  return { start: at, end: upto, query };
}

/** Replace the @ being typed with @handle and a trailing space. */
export function applyMention(value: string, token: MentionToken, handle: string, limit: number): { value: string; caret: number } {
  const insertion = `@${handle} `;
  const next = (value.slice(0, token.start) + insertion + value.slice(token.end)).slice(0, limit);
  return { value: next, caret: Math.min(token.start + insertion.length, next.length) };
}

function mentionable(handle: string): boolean {
  const folded = handle.toLowerCase();
  return folded.length >= 3 && folded.length <= 20 && !folded.includes('--');
}
