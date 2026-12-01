import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importProtocol } from '../src/codec.ts';
import { exportDicom } from '../src/dicom.ts';
import { blankDraft } from '../src/model.ts';

const load = (path: string) => importProtocol(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('DICOM export rejects required substring rules and supports the same geometry in layout-only mode', () => {
  const draft = load('../examples/installation-extension/protocol.json');
  assert.throws(() => exportDicom(draft, { mode: 'selectors' }), /required rules must use Equals/);
  assert.throws(() => exportDicom(draft, { mode: 'layout', modality: 'ct' }), /uppercase DICOM modality/);
  const bytes = exportDicom(draft, { mode: 'layout', modality: 'CT' });
  assert.equal(new TextDecoder().decode(bytes.subarray(128, 132)), 'DICM');
  assert.equal(draft.selectors[0].rules[1].operator, 'containsI');
});

test('DICOM export validates geometry and requires an assigned selector in selector mode', () => {
  const draft = blankDraft();
  assert.throws(() => exportDicom(draft, { mode: 'selectors' }), /Assign a selector/);
  draft.viewports[0].width = 5;
  assert.throws(() => exportDicom(draft, { mode: 'layout', modality: 'CT' }), /fit inside/);
});

test('DICOM selector export validates value representations', () => {
  const draft = load('../examples/fixtures/breast-protocol.json');
  draft.selectors[0].rules[1].value = 'First\\Second';
  assert.throws(() => exportDicom(draft, { mode: 'selectors' }), /single series description/);
});
