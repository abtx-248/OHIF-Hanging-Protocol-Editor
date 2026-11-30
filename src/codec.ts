import {
  blankDraft, exportPrefix, grid, targetOhifVersion, validate, validSize,
} from './model.ts';
import type { Attribute, Draft, Rect, Rule } from './model.ts';

const stageName = 'Stack layout';
const toolGroupId = 'default';

function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

function record(value: unknown, path: string, keys?: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    fail(path, 'Expected an object.');
  }
  const object = value as Record<string, unknown>;
  for (const key of Object.keys(object)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key) || (keys && !keys.includes(key))) {
      fail(`${path}.${key}`, 'Unsupported field.');
    }
  }
  return object;
}

function array<T>(value: unknown, path: string, maximum: number, read: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value) || value.length > maximum) fail(path, `Expected an array with at most ${maximum} entries.`);
  return value.map((item, index) => read(item, `${path}[${index}]`));
}

function string(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'Expected text.');
  return value;
}

function number(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'Expected a finite number.');
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'Expected a boolean.');
  return value;
}

function supported(value: unknown, expected: unknown, path: string) {
  if (value !== undefined && value !== expected) fail(path, 'Unsupported value.');
}

function rect(value: unknown, path: string, withSelector = false): Rect {
  const keys = ['x', 'y', 'width', 'height'];
  const fields = record(value, path, withSelector ? [...keys, 'selectorId'] : keys);
  return {
    x: number(fields.x, path + '.x'), y: number(fields.y, path + '.y'),
    width: number(fields.width, path + '.width'), height: number(fields.height, path + '.height'),
  };
}

function checked(draft: Draft, forProtocol: boolean): Draft {
  const issue = validate(draft, forProtocol)[0];
  if (issue) fail(issue.path, issue.message);
  return draft;
}

function compileRule(rule: Rule) {
  return {
    attribute: rule.attribute, constraint: { [rule.operator]: rule.operator === 'includes' ? [rule.value] : rule.value },
    required: rule.required, weight: rule.weight,
  };
}

export function compile(draft: Draft, id = exportPrefix + draft.id, selectorPrefix = '') {
  checked(draft, true);
  return {
    id,
    name: draft.name,
    numberOfPriorsReferenced: -1 as const,
    protocolMatchingRules: draft.studyRules.map(compileRule),
    displaySetSelectors: Object.fromEntries(draft.selectors.map(selector => [
      selectorPrefix + selector.id,
      { seriesMatchingRules: selector.rules.map(compileRule) },
    ])),
    stages: [{
      id: 'stack-layout',
      name: stageName,
      viewportStructure: {
        layoutType: 'grid',
        properties: {
          rows: draft.rows,
          columns: draft.columns,
          layoutOptions: draft.viewports.map(({ x, y, width, height }) => ({
            x: x / draft.columns, y: y / draft.rows,
            width: width / draft.columns, height: height / draft.rows,
          })),
        },
      },
      viewports: draft.viewports.map(({ selectorId }, index) => ({
        viewportOptions: { viewportId: `hp-stack-${index + 1}`, viewportType: 'stack', toolGroupId },
        displaySets: selectorId === null ? [] : [{ id: selectorPrefix + selectorId }],
      })),
    }],
  };
}

function importRule(value: unknown, path: string): Rule {
  const rule = record(value, path, ['attribute', 'constraint', 'required', 'weight']);
  const constraint = record(rule.constraint, path + '.constraint', ['equals', 'includes', 'containsI']);
  const keys = Object.keys(constraint);
  if (keys.length !== 1) fail(path + '.constraint', 'Expected exactly one supported operator.');
  const operator = keys[0] as Rule['operator'];
  const valuePath = path + '.constraint.' + operator;
  const values = operator === 'includes'
    ? array(constraint[operator], valuePath, 1, string)
    : [string(constraint[operator], valuePath)];
  if (values.length !== 1) fail(valuePath, 'Expected one modality.');
  return {
    attribute: string(rule.attribute, path + '.attribute') as Attribute,
    operator,
    value: values[0],
    required: boolean(rule.required ?? false, path + '.required'),
    weight: number(rule.weight ?? 1, path + '.weight'),
  };
}

function parseJson(source: string): unknown {
  if (source.length > 500_000) fail('$', 'JSON exceeds the editor size limit.');
  return JSON.parse(source);
}

export function importProtocol(source: string): Draft {
  const root = record(parseJson(source), '$', [
    'id', 'name', 'numberOfPriorsReferenced', 'protocolMatchingRules', 'displaySetSelectors', 'stages',
  ]);
  const id = string(root.id, '$.id');
  supported(root.numberOfPriorsReferenced, -1, '$.numberOfPriorsReferenced');
  const [stage] = array(root.stages, '$.stages', 1, (value, path) => record(value, path, [
    'id', 'name', 'viewportStructure', 'viewports',
  ]));
  if (!stage) fail('$.stages', 'Expected one stage.');
  const stagePath = '$.stages[0]';
  if (stage.name !== undefined) string(stage.name, stagePath + '.name');
  if (stage.id !== undefined) string(stage.id, stagePath + '.id');
  const structurePath = stagePath + '.viewportStructure';
  const structure = record(stage.viewportStructure, structurePath, ['layoutType', 'properties']);
  supported(structure.layoutType, 'grid', structurePath + '.layoutType');
  const propertiesPath = structurePath + '.properties';
  const props = record(structure.properties, propertiesPath, ['rows', 'columns', 'layoutOptions']);
  const rows = number(props.rows, propertiesPath + '.rows');
  const columns = number(props.columns, propertiesPath + '.columns');
  if (!validSize(rows) || !validSize(columns)) fail(propertiesPath, 'Choose 1–3 rows and columns.');
  const layoutPath = propertiesPath + '.layoutOptions';
  const implicit = props.layoutOptions === undefined
    || (Array.isArray(props.layoutOptions) && props.layoutOptions.length === 0);
  const bounds = implicit ? grid(rows, columns) : array(props.layoutOptions, layoutPath, 9, (value, path) => {
    const r = rect(value, path);
    const scaled = [r.x * columns, r.y * rows, r.width * columns, r.height * rows];
    if (scaled.some(n => Math.abs(n - Math.round(n)) > 0.000001)) {
      fail(path, 'Viewport must align to the base grid.');
    }
    const [x, y, width, height] = scaled.map(Math.round);
    return { x, y, width, height };
  });
  const viewports = array(stage.viewports, stagePath + '.viewports', 9, (value, path) => {
    const viewport = record(value, path, ['viewportOptions', 'displaySets']);
    const options = record(viewport.viewportOptions ?? {}, path + '.viewportOptions', [
      'viewportId', 'viewportType', 'toolGroupId',
    ]);
    if (options.viewportId !== undefined) string(options.viewportId, path + '.viewportOptions.viewportId');
    supported(options.viewportType, 'stack', path + '.viewportOptions.viewportType');
    supported(options.toolGroupId, toolGroupId, path + '.viewportOptions.toolGroupId');
    const [selectorId] = array(viewport.displaySets, path + '.displaySets', 1, (item, itemPath) => {
      const displaySet = record(item, itemPath, ['id']);
      return string(displaySet.id, itemPath + '.id');
    });
    return selectorId ?? null;
  });
  if (viewports.length !== bounds.length) fail(stagePath + '.viewports', 'Expected one viewport for each layout rectangle.');
  const selectors = Object.entries(record(root.displaySetSelectors, '$.displaySetSelectors')).map(([key, value]) => {
    const path = `$.displaySetSelectors.${key}`;
    const selector = record(value, path, ['id', 'seriesMatchingRules']);
    supported(selector.id, key, path + '.id');
    return { id: key, name: key, rules: array(selector.seriesMatchingRules, path + '.seriesMatchingRules', 20, importRule) };
  });
  return checked({
    ...blankDraft(id.startsWith(exportPrefix) ? id.slice(exportPrefix.length) : undefined),
    name: string(root.name ?? id, '$.name'),
    rows, columns,
    viewports: bounds.map(({ x, y, width, height }, i) => ({ x, y, width, height, selectorId: viewports[i] })),
    studyRules: array(root.protocolMatchingRules ?? [], '$.protocolMatchingRules', 20, importRule),
    selectors,
  }, true);
}

function readRule(value: unknown, path: string): Rule {
  const rule = record(value, path, ['attribute', 'operator', 'value', 'required', 'weight']);
  return {
    attribute: string(rule.attribute, path + '.attribute') as Attribute,
    operator: string(rule.operator, path + '.operator') as Rule['operator'],
    value: string(rule.value, path + '.value'),
    required: boolean(rule.required, path + '.required'),
    weight: number(rule.weight, path + '.weight'),
  };
}

export function readDraft(source: string): Draft {
  const draft = record(parseJson(source), '$', [
    'schemaVersion', 'targetOhifVersion', 'id', 'name', 'rows', 'columns', 'viewports', 'studyRules', 'selectors',
  ]);
  // Version 0 used the same grid and rule fields before host compatibility was recorded.
  const legacy = draft.schemaVersion === 0;
  if (!legacy && draft.schemaVersion !== 1) fail('$.schemaVersion', 'Unsupported draft version.');
  if ((!legacy || draft.targetOhifVersion !== undefined) && draft.targetOhifVersion !== targetOhifVersion) {
    fail('$.targetOhifVersion', 'This draft targets a different OHIF version.');
  }
  return checked({
    schemaVersion: 1,
    targetOhifVersion,
    id: string(draft.id, '$.id'),
    name: string(draft.name, '$.name'),
    rows: number(draft.rows, '$.rows'),
    columns: number(draft.columns, '$.columns'),
    viewports: array(draft.viewports, '$.viewports', 9, (value, path) => {
      const bounds = rect(value, path, true);
      const { selectorId } = record(value, path);
      return { ...bounds, selectorId: selectorId === null ? null : string(selectorId, path + '.selectorId') };
    }),
    studyRules: array(draft.studyRules, '$.studyRules', 20, readRule),
    selectors: array(draft.selectors, '$.selectors', 20, (value, path) => {
      const selector = record(value, path, ['id', 'name', 'rules']);
      return {
        id: string(selector.id, path + '.id'),
        name: string(selector.name, path + '.name'),
        rules: array(selector.rules, path + '.rules', 20, readRule),
      };
    }),
  }, false);
}
