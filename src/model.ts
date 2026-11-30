export const targetOhifVersion = '3.11.0';
export const exportPrefix = 'abtx.hp.';
export const previewPrefix = 'abtx.hp-preview.';
export const operators = {
  ModalitiesInStudy: ['includes'],
  Modality: ['equals'],
  SeriesDescription: ['equals', 'containsI'],
} as const;

export type Attribute = keyof typeof operators;
export type Rule = {
  attribute: Attribute;
  operator: 'equals' | 'includes' | 'containsI';
  value: string;
  required: boolean;
  weight: number;
};
export type Rect = { x: number; y: number; width: number; height: number };
export type Viewport = Rect & { selectorId: string | null };
export type Selector = { id: string; name: string; rules: Rule[] };
export type Draft = {
  schemaVersion: 1;
  targetOhifVersion: typeof targetOhifVersion;
  id: string;
  name: string;
  rows: number;
  columns: number;
  viewports: Viewport[];
  studyRules: Rule[];
  selectors: Selector[];
};

export function grid(rows: number, columns: number): Viewport[] {
  return Array.from({ length: rows * columns }, (_, index) => ({
    x: index % columns, y: Math.floor(index / columns), width: 1, height: 1, selectorId: null,
  }));
}

export function blankDraft(id: string = crypto.randomUUID()): Draft {
  return {
    schemaVersion: 1, targetOhifVersion, id, name: 'Untitled protocol',
    rows: 2, columns: 2, viewports: grid(2, 2), studyRules: [], selectors: [],
  };
}

export function mergeBounds(a: Rect, b: Rect): Rect | null {
  const horizontal = a.y === b.y && a.height === b.height
    && (a.x + a.width === b.x || b.x + b.width === a.x);
  const vertical = a.x === b.x && a.width === b.width
    && (a.y + a.height === b.y || b.y + b.height === a.y);
  if (horizontal) return { x: Math.min(a.x, b.x), y: a.y, width: a.width + b.width, height: a.height };
  if (vertical) return { x: a.x, y: Math.min(a.y, b.y), width: a.width, height: a.height + b.height };
  return null;
}

export function merge(draft: Draft, first: number, second: number, choice?: string | null): Draft {
  const a = draft.viewports[first];
  const b = draft.viewports[second];
  const bounds = a && b && first !== second && mergeBounds(a, b);
  if (!bounds) throw new Error('Select two viewports that share a full edge.');
  if (choice !== undefined && choice !== a.selectorId && choice !== b.selectorId) {
    throw new Error('Choose a selector from the two viewports.');
  }
  if (a.selectorId && b.selectorId && a.selectorId !== b.selectorId && !choice) {
    throw new Error('Choose which selector to keep.');
  }
  const selectorId = choice === undefined ? a.selectorId ?? b.selectorId : choice;
  const viewports = draft.viewports.filter((_, index) => index !== first && index !== second);
  viewports.push({ ...bounds, selectorId });
  viewports.sort((left, right) => left.y - right.y || left.x - right.x);
  return { ...draft, viewports };
}

export type History = { past: Draft[]; current: Draft; future: Draft[] };

export function edit(history: History, current: Draft): History {
  return { past: [...history.past.slice(-49), history.current], current, future: [] };
}

export function undo(history: History): History {
  const current = history.past.at(-1);
  return current
    ? { past: history.past.slice(0, -1), current, future: [history.current, ...history.future] }
    : history;
}

export function redo(history: History): History {
  const [current, ...future] = history.future;
  return current ? { past: [...history.past, history.current], current, future } : history;
}

export type Issue = { path: string; message: string };
export const validId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id)
  && !Object.hasOwn(Object.prototype, id) && id !== 'prototype';
const validName = (value: string) => value.trim().length > 0 && value.length <= 120;
export const validSize = (size: number) => Number.isInteger(size) && size >= 1 && size <= 3;

export function validate(draft: Draft, forProtocol = true): Issue[] {
  const errors: Issue[] = [];
  const add = (path: string, message: string) => errors.push({ path, message });
  if (!validId(draft.id)) add('id', 'Use an ID with 1–80 letters, digits, hyphens, or underscores.');
  if (!validName(draft.name)) add('name', 'Enter a name of 1–120 characters.');
  if (!validSize(draft.rows) || !validSize(draft.columns)) add('grid', 'Choose 1–3 rows and columns.');

  const ids = new Set<string>();
  const names = new Set<string>();
  function checkRules(rules: Rule[], path: string, study: boolean) {
    if (rules.length > 20) add(path, 'Use at most 20 rules.');
    rules.forEach((rule, i) => {
      const key = `${path}[${i}]`;
      if (!Object.hasOwn(operators, rule.attribute) || study !== (rule.attribute === 'ModalitiesInStudy')) {
        add(key + '.attribute', 'Choose a supported attribute.');
      } else if (!(operators[rule.attribute] as readonly string[]).includes(rule.operator)) {
        add(key + '.operator', 'Choose an operator supported for this attribute.');
      }
      if (!rule.value.trim() || rule.value.length > 256) add(key + '.value', 'Enter 1–256 characters.');
      if (!Number.isInteger(rule.weight) || rule.weight < 1 || rule.weight > 100) {
        add(key + '.weight', 'Enter a whole number from 1 to 100.');
      }
    });
  }
  checkRules(draft.studyRules, 'studyRules', true);
  if (draft.selectors.length > 20) add('selectors', 'Use at most 20 selectors.');
  draft.selectors.forEach((selector, i) => {
    const path = `selectors[${i}]`;
    const name = selector.name.trim().toLowerCase();
    if (!validId(selector.id) || ids.has(selector.id)) add(path + '.id', 'Use a unique selector ID.');
    if (!validName(selector.name) || names.has(name)) add(path + '.name', 'Enter a unique selector name of 1–120 characters.');
    ids.add(selector.id);
    names.add(name);
    if (forProtocol && !selector.rules.length) add(path + '.rules', 'Add at least one matching rule.');
    checkRules(selector.rules, path + '.rules', false);
  });

  if (draft.viewports.length < 1 || draft.viewports.length > 9) add('viewports', 'Use 1–9 viewports.');
  const cells = new Set<string>();
  draft.viewports.forEach(({ x, y, width, height, selectorId }, i) => {
    const path = `viewports[${i}]`;
    if (selectorId !== null && !ids.has(selectorId)) add(path + '.selectorId', 'Choose an existing selector.');
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1
      || height < 1 || x + width > draft.columns || y + height > draft.rows
      || !validSize(draft.rows) || !validSize(draft.columns)) {
      add(path, 'Viewport must align to the grid and fit inside it.');
      return;
    }
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        const cell = `${row},${col}`;
        if (cells.has(cell)) add(path, 'Viewports must not overlap.');
        cells.add(cell);
      }
    }
  });
  if (cells.size !== draft.rows * draft.columns) add('viewports', 'Viewports must cover the entire grid.');
  if (forProtocol && !draft.viewports.some(viewport => viewport.selectorId !== null)) {
    add('viewports', 'Assign a selector to at least one viewport.');
  }
  return errors;
}
