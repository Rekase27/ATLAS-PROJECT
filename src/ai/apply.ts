import type { NoteSnapshot, Vault } from '../vault/vault';

/** The previous version could not be kept in the Trash, so nothing was applied. */
export class BeforeCopyError extends Error {
  constructor(override readonly cause: unknown) {
    super("Couldn't keep a copy of the current note");
    this.name = 'BeforeCopyError';
  }
}

/** Label of the copy of a note's previous text that Apply leaves in the Trash. */
export const BEFORE_LABEL = 'before Claude';

export type ApplyResult =
  | { status: 'applied'; hash: string; before: string; beforeTrashPath: string }
  | { status: 'stale'; current: NoteSnapshot }
  | { status: 'unchanged' }
  | { status: 'conflict'; conflictPath: string };

/**
 * Replaces a note's text with Claude's version, but only if the note still matches the version the comparison was
 * built from. The previous text is written to the Trash first; if that fails, the error propagates and the note is
 * left untouched.
 */
export async function applyReply(vault: Vault, path: string, next: string, baseHash: string): Promise<ApplyResult> {
  const current = await vault.read(path);
  if (current.hash !== baseHash) return { status: 'stale', current };
  if (current.content === next) return { status: 'unchanged' };
  let beforeTrashPath: string;
  try {
    beforeTrashPath = await vault.trashCopy(path, current.content, BEFORE_LABEL);
  } catch (e) {
    throw new BeforeCopyError(e);
  }
  const res = await vault.save(path, next, baseHash);
  if (res.status === 'conflict') return { status: 'conflict', conflictPath: res.conflictPath };
  return { status: 'applied', hash: res.hash, before: current.content, beforeTrashPath };
}

/** Puts the previous text back, unless the note was edited after Apply. */
export async function undoApply(
  vault: Vault,
  path: string,
  before: string,
  appliedHash: string,
): Promise<{ status: 'undone'; hash: string } | { status: 'changed' }> {
  const current = await vault.read(path);
  if (current.hash !== appliedHash) return { status: 'changed' };
  const res = await vault.save(path, before, appliedHash);
  if (res.status === 'conflict') return { status: 'changed' };
  return { status: 'undone', hash: res.hash };
}

/** Saves Claude's version as "<name> (Claude).md" beside the note. Returns the new path. */
export async function saveAsNew(vault: Vault, path: string, content: string): Promise<string> {
  const target = await vault.availablePath(path, 'Claude');
  return (await vault.create(target, content)).path;
}
