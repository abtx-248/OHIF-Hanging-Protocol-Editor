import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compile, importProtocol, readDraft } from '../src/codec.ts';
import { blankDraft, edit, grid, merge, redo, undo, validate } from '../src/model.ts';
import { listDrafts, saveDraft } from '../src/storage.ts';

const fixture = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const draftJson = fixture('../examples/fixtures/sample-draft.json');
const protocolJson = fixture('../examples/installation-extension/protocol.json');
const sample = readDraft(draftJson);

test('compiles supported rule shapes and normalized merged geometry', () => {
  const protocol = compile(sample);
  assert.deepEqual(protocol, JSON.parse(protocolJson));
  assert.equal(protocol.id, 'abtx.hp.synthetic-ct');
  assert.deepEqual(protocol.protocolMatchingRules[0].constraint, { includes: ['CT'] });
  assert.deepEqual(protocol.stages[0].viewportStructure.properties.layoutOptions, [
    { x: 0, y: 0, width: 1, height: 0.5 },
    { x: 0, y: 0.5, width: 0.5, height: 0.5 },
    { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
  ]);
  assert.deepEqual(protocol.stages[0].viewports.map(viewport => viewport.displaySets[0].id),
    ['axial', 'coronal', 'sagittal']);
  assert.equal(compile({ ...sample, name: 'Renamed' }).id, protocol.id);
  assert.ok(!('schemaVersion' in protocol));
});

test('round-trips supported OHIF JSON and imports an implicit grid', () => {
  assert.deepEqual(compile(importProtocol(protocolJson)), JSON.parse(protocolJson));
  const protocol = JSON.parse(protocolJson);
  protocol.id = 'external-id';
  const stage = protocol.stages[0];
  stage.viewportStructure.properties = { rows: 1, columns: 3 };
  const imported = importProtocol(JSON.stringify(protocol));
  assert.notEqual(imported.id, protocol.id);
  assert.deepEqual(imported.viewports.map(viewport => viewport.x), [0, 1, 2]);
  assert.deepEqual(imported.viewports.map(viewport => viewport.selectorId), ['axial', 'coronal', 'sagittal']);
});

test('rejects unsupported fields, viewport types and mistyped values by path', () => {
  const protocol = JSON.parse(protocolJson);
  protocol.callbacks = { onProtocolEnter: [] };
  assert.throws(() => importProtocol(JSON.stringify(protocol)), /\$\.callbacks: Unsupported field/);
  delete protocol.callbacks;
  protocol.stages[0].viewports[1].viewportOptions.viewportType = 'volume';
  assert.throws(() => importProtocol(JSON.stringify(protocol)), /viewports\[1\]\.viewportOptions\.viewportType/);
  protocol.stages[0].viewports[1].viewportOptions.viewportType = 'stack';
  protocol.displaySetSelectors.axial.seriesMatchingRules[0].constraint.equals = false;
  assert.throws(() => importProtocol(JSON.stringify(protocol)), /seriesMatchingRules\[0\]\.constraint\.equals/);
  assert.throws(() => importProtocol('{"__proto__":{}}'), /Unsupported field/);
});

test('reports coverage, overlaps, dangling references, duplicate selectors and invalid rules', () => {
  const draft = structuredClone(sample);
  draft.viewports[0].width = 1;
  draft.viewports[1].y = 0;
  draft.viewports[2].selectorId = 'deleted';
  draft.selectors[1].id = draft.selectors[0].id;
  draft.selectors[1].name = draft.selectors[0].name.toLowerCase();
  draft.selectors[0].rules[0].weight = Infinity;
  draft.selectors[0].rules[0].operator = 'includes';
  const paths = validate(draft).map(issue => issue.path);
  for (const path of [
    'viewports', 'viewports[1]', 'viewports[2].selectorId', 'selectors[1].id', 'selectors[1].name',
    'selectors[0].rules[0].weight', 'selectors[0].rules[0].operator',
  ]) assert.ok(paths.includes(path), path);
  assert.deepEqual(compile({
    ...sample,
    viewports: sample.viewports.map((viewport, index) => index ? viewport : { ...viewport, selectorId: null }),
  }).stages[0].viewports[0].displaySets, []);
  assert.throws(() => compile(blankDraft()), /Assign a selector/);
});

test('merges full horizontal and vertical edges, including already merged areas', () => {
  const draft = blankDraft('merge');
  const top = merge(draft, 0, 1);
  const both = merge(top, 1, 2);
  assert.deepEqual(merge(both, 0, 1).viewports, [{ x: 0, y: 0, width: 2, height: 2, selectorId: null }]);
  assert.deepEqual(merge(draft, 0, 2).viewports[0], { x: 0, y: 0, width: 1, height: 2, selectorId: null });
  assert.throws(() => merge(draft, 0, 3), /full edge/);
  assert.throws(() => merge(draft, 0, 0), /full edge/);
  assert.throws(() => merge(top, 0, 1), /full edge/);
});

test('requires the merge choice and restores assignments through undo and redo', () => {
  const viewports = grid(2, 2);
  viewports[0].selectorId = 'axial';
  viewports[1].selectorId = 'coronal';
  const before = { ...sample, viewports };
  assert.throws(() => merge(before, 0, 1), /Choose which selector/);
  assert.throws(() => merge(before, 0, 1, 'sagittal'), /from the two viewports/);
  const current = merge(before, 0, 1, 'coronal');
  const after = edit({ past: [], current: before, future: [] }, current);
  assert.equal(after.current.viewports[0].selectorId, 'coronal');
  assert.deepEqual(undo(after).current, before);
  assert.deepEqual(redo(undo(after)).current, current);
});

test('reads version 0, rejects incompatible drafts and saves browser-local drafts by ID', () => {
  const { targetOhifVersion, ...v0 } = JSON.parse(draftJson);
  assert.deepEqual(readDraft(JSON.stringify({ ...v0, schemaVersion: 0 })), sample);
  assert.throws(() => readDraft(JSON.stringify({ ...sample, schemaVersion: 9 })), /schemaVersion/);
  assert.throws(() => readDraft(JSON.stringify({ ...sample, targetOhifVersion: '3.12.0' })), /targetOhifVersion/);
  const entries = new Map<string, string>([['other-app', 'unrelated']]);
  const storage: Storage = {
    get length() { return entries.size; },
    getItem: key => entries.get(key) ?? null,
    key: index => [...entries.keys()][index] ?? null,
    setItem: (key, value) => { entries.set(key, value); },
    clear: () => entries.clear(),
    removeItem: key => { entries.delete(key); },
  };
  saveDraft(storage, sample);
  saveDraft(storage, { ...sample, name: 'Renamed' });
  assert.deepEqual(listDrafts(storage), { drafts: [{ ...sample, name: 'Renamed' }], failed: [] });
  const key = storage.key(1)!;
  storage.setItem(key, 'broken');
  assert.deepEqual(listDrafts(storage), { drafts: [], failed: [sample.id] });
  assert.throws(() => saveDraft({ ...storage, setItem() { throw new Error('quota'); } }, sample), /quota/);
});
