/**
 * Decide what a successful canvas PUT means for callers.
 *
 * Autosave bumps a revision while an explicit save() is in flight (node status
 * flips to running, viewport settles, etc.). The write still landed; returning
 * false there made ecommerce generation abort with "Canvas not saved".
 */
export function afterSuccessfulCanvasWrite(args: {
  isCurrent: boolean;
  writing: number;
  revision: number;
}): { ok: boolean; applyLocal: boolean } {
  if (!args.isCurrent) return { ok: false, applyLocal: false };
  return { ok: true, applyLocal: args.writing === args.revision };
}
