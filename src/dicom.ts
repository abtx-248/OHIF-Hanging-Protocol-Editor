import { validate } from './model.ts';
import type { Draft, Rule } from './model.ts';

const hangingProtocolStorage = '1.2.840.10008.5.1.4.38.1';
const explicitLittleEndian = '1.2.840.10008.1.2.1';
const implementationUid = '2.25.178722906146356886745498197851223797901';
const encoder = new TextEncoder();

type Dataset = Element[];
type Element =
  | [tag: number, vr: 'CS' | 'DT' | 'LO' | 'SH' | 'UI', value: string]
  | [tag: number, vr: 'AT' | 'FD' | 'UL' | 'US', value: number[]]
  | [tag: number, vr: 'SQ', value: Dataset[]]
  | [tag: number, vr: 'OB', value: Uint8Array];

function join(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function writeTag(view: DataView, offset: number, tag: number) {
  view.setUint16(offset, tag >>> 16, true);
  view.setUint16(offset + 2, tag & 0xffff, true);
}

function writeItem(dataset: Dataset) {
  const value = writeDataset(dataset);
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  writeTag(view, 0, 0xfffee000);
  view.setUint32(4, value.length, true);
  return join([header, value]);
}

function writeElement([tag, vr, value]: Element) {
  let bytes: Uint8Array;
  if (typeof value === 'string') {
    bytes = encoder.encode(value);
    if (bytes.length % 2) bytes = join([bytes, Uint8Array.of(vr === 'UI' ? 0 : 32)]);
  } else if (vr === 'SQ') {
    bytes = join(value.map(writeItem));
  } else if (vr === 'OB') {
    bytes = value;
  } else {
    const width = vr === 'FD' ? 8 : vr === 'US' ? 2 : 4;
    bytes = new Uint8Array(value.length * width);
    const view = new DataView(bytes.buffer);
    value.forEach((number, index) => {
      const offset = index * width;
      switch (vr) {
        case 'AT': writeTag(view, offset, number); break;
        case 'FD': view.setFloat64(offset, number, true); break;
        case 'UL': view.setUint32(offset, number, true); break;
        case 'US': view.setUint16(offset, number, true); break;
      }
    });
  }
  const long = vr === 'SQ' || vr === 'OB';
  const header = new Uint8Array(long ? 12 : 8);
  const view = new DataView(header.buffer);
  writeTag(view, 0, tag);
  header.set(encoder.encode(vr), 4);
  if (long) view.setUint32(8, bytes.length, true);
  else view.setUint16(6, bytes.length, true);
  return join([header, bytes]);
}

function writeDataset(dataset: Dataset) {
  return join([...dataset].sort(([a], [b]) => a - b).map(writeElement));
}

function modalityCode(value: string, field: string) {
  if (!/^[A-Z0-9_]{1,16}$/.test(value)) {
    throw new Error(`${field} must be an uppercase DICOM modality code such as CT, MG, or US.`);
  }
  return value;
}

function displayText(value: string, max: number, fallback: string) {
  return Array.from(value.replace(/[\\\p{Cc}]/gu, ' ').trim()).slice(0, max).join('').trimEnd() || fallback;
}

function imageSelector(rule: Rule, label: string): Dataset {
  if (rule.operator !== 'equals') {
    throw new Error(`${label}: required rules must use Equals for DICOM export. Edit the rule or export layout only.`);
  }
  const modality = rule.attribute === 'Modality';
  if (modality) modalityCode(rule.value, label);
  else if (Array.from(rule.value).length > 64 || /[\\\p{Cc}]/u.test(rule.value)) {
    throw new Error(`${label}: use a single series description of up to 64 characters without backslashes or control characters.`);
  }
  return [
    [0x00720024, 'CS', 'NO_MATCH'], // Image Set Selector Usage Flag
    [0x00720026, 'AT', [modality ? 0x00080060 : 0x0008103e]],
    [0x00720028, 'US', [1]],
    [0x00720050, 'CS', modality ? 'CS' : 'LO'],
    modality ? [0x00720062, 'CS', rule.value] : [0x00720066, 'LO', rule.value],
  ];
}

export type DicomExportOptions = { mode: 'selectors' } | { mode: 'layout'; modality: string };

export function exportDicom(draft: Draft, options: DicomExportOptions, now = new Date()) {
  const layoutOnly = options.mode === 'layout';
  const checkedDraft = layoutOnly ? {
    ...draft, studyRules: [], selectors: [],
    viewports: draft.viewports.map(viewport => ({ ...viewport, selectorId: null })),
  } : draft;
  const issue = validate(checkedDraft, false)[0];
  if (issue) throw new Error(issue.message);

  const selectors = new Map(draft.selectors.map(selector => [selector.id, selector]));
  const boxes = checkedDraft.viewports.flatMap((viewport, index) => {
    if (options.mode === 'layout') {
      const value = modalityCode(options.modality, 'Layout modality');
      const rule: Rule = { attribute: 'Modality', operator: 'equals', value, required: true, weight: 1 };
      return [{ viewport, key: value, label: `Viewport ${index + 1}`, rules: [rule] }];
    }
    if (!viewport.selectorId) return [];
    const selector = selectors.get(viewport.selectorId)!;
    const rules = selector.rules.filter(rule => rule.required);
    if (!rules.length) throw new Error(`${selector.name}: add a required rule or export layout only.`);
    return [{ viewport, key: selector.id, label: selector.name, rules }];
  });
  if (!boxes.length) throw new Error('Assign a selector to a viewport or export layout only.');

  const modalities = new Set(checkedDraft.studyRules.filter(rule => rule.required).map(rule =>
    modalityCode(rule.value, 'Study eligibility')
  ));
  if (!modalities.size) {
    for (const { rules } of boxes) {
      for (const rule of rules) {
        if (rule.attribute === 'Modality') modalities.add(modalityCode(rule.value, 'Selector modality'));
      }
    }
  }
  if (!modalities.size) throw new Error('Add a required study or selector modality, or export layout only.');

  const imageSets: Dataset[] = [];
  const imageSetNumbers = new Map<string, number>();
  const displaySets = boxes.map(({ viewport: { x, y, width, height }, key, label, rules }, index): Dataset => {
    let imageSet = imageSetNumbers.get(key);
    if (imageSet === undefined) {
      imageSet = imageSets.length + 1;
      imageSetNumbers.set(key, imageSet);
      imageSets.push([
        [0x00720022, 'SQ', rules.map(rule => imageSelector(rule, label))],
        [0x00720030, 'SQ', [[
          [0x00720032, 'US', [imageSet]],
          [0x00720034, 'CS', 'RELATIVE_TIME'],
          [0x00720038, 'US', [0, 0]],
          [0x0072003a, 'CS', 'DAYS'],
          [0x00720040, 'LO', displayText(label, 64, 'Image set')],
        ]]],
      ]);
    }
    return [
      [0x00720032, 'US', [imageSet]],
      [0x00720202, 'US', [index + 1]],
      [0x00720203, 'LO', displayText(label, 64, 'Viewport')],
      [0x00720204, 'US', [1]],
      [0x00720300, 'SQ', [[
        // DICOM uses a bottom-left origin and stores upper-left then lower-right.
        [0x00720108, 'FD', [
          x / draft.columns, (draft.rows - y) / draft.rows,
          (x + width) / draft.columns, (draft.rows - y - height) / draft.rows,
        ]],
        [0x00720302, 'US', [1]],
        [0x00720304, 'CS', 'STACK'],
      ]]],
      [0x00720400, 'SQ', []],
      [0x00720600, 'SQ', []],
    ];
  });

  const random = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('');
  const uid = `2.25.${BigInt('0x' + hex)}`;
  const timestamp = now.toISOString().slice(0, 19).replace(/[-T:]/g, '') + '+0000';
  const meta = writeDataset([
    [0x00020001, 'OB', Uint8Array.of(0, 1)],
    [0x00020002, 'UI', hangingProtocolStorage],
    [0x00020003, 'UI', uid],
    [0x00020010, 'UI', explicitLittleEndian],
    [0x00020012, 'UI', implementationUid],
    [0x00020013, 'SH', 'ABTX_HPE_1'],
  ]);
  return join([
    new Uint8Array(128), encoder.encode('DICM'), writeElement([0x00020000, 'UL', [meta.length]]), meta,
    writeDataset([
      [0x00080005, 'CS', 'ISO_IR 192'],
      [0x00080016, 'UI', hangingProtocolStorage],
      [0x00080018, 'UI', uid],
      [0x00720002, 'SH', displayText(draft.name, 16, 'Hanging Protocol')],
      [0x00720004, 'LO', displayText(draft.name, 64, 'Hanging Protocol')],
      [0x00720006, 'CS', 'SINGLE_USER'],
      [0x00720008, 'LO', 'OHIF Hanging Protocol Editor'],
      [0x0072000a, 'DT', timestamp],
      [0x0072000c, 'SQ', [...modalities].map((value): Dataset => [
        [0x00080060, 'CS', value],
        [0x00081032, 'SQ', []],
        [0x0040100a, 'SQ', []],
      ])],
      [0x0072000e, 'SQ', []],
      [0x00720014, 'US', [0]],
      [0x00720020, 'SQ', imageSets],
      [0x00720100, 'US', [1]],
      [0x00720102, 'SQ', []],
      [0x00720200, 'SQ', displaySets],
      [0x00720208, 'CS', 'MAINTAIN_LAYOUT'],
    ]),
  ]);
}
