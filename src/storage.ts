import { readDraft } from './codec.ts';
import type { Draft } from './model.ts';

const prefix = 'abtx.hanging-protocol-editor.draft.';

export function listDrafts(storage: Storage) {
  const drafts: Draft[] = [];
  const failed: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const source = storage.getItem(key);
    try {
      if (source === null) continue;
      const draft = readDraft(source);
      if (key !== prefix + draft.id) throw new Error('Draft ID does not match its storage key.');
      drafts.push(draft);
    } catch {
      failed.push(key.slice(prefix.length));
    }
  }
  drafts.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { drafts, failed };
}

export function saveDraft(storage: Storage, draft: Draft) {
  const source = JSON.stringify(draft);
  readDraft(source);
  storage.setItem(prefix + draft.id, source);
}
