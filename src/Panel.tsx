import { exportDicom } from './dicom.ts';
import React, { useEffect, useId, useState, useSyncExternalStore } from 'react';
import {
  blankDraft, edit, grid, merge, mergeBounds, operators, redo, undo, validate,
} from './model.ts';
import { compile, importProtocol } from './codec.ts';
import { listDrafts, saveDraft } from './storage.ts';
import { getIdlePreview } from './preview.ts';
import type { Attribute, Draft, History, Issue, Rule } from './model.ts';
import type { PreviewSession } from './preview.ts';
import './panel.css';

const labels: Record<Attribute, string> = {
  ModalitiesInStudy: 'Modalities in study',
  Modality: 'Modality',
  SeriesDescription: 'Series description',
};
const operatorLabels = { equals: 'Equals', includes: 'Includes', containsI: 'Contains (ignore case)' };
const noSubscription = () => () => {};

function Errors({ issues, path }: { issues: Issue[]; path: string }) {
  return issues.filter(issue => issue.path === path).map((issue, index) =>
    <p className="hpe-error" key={index}>{issue.message}</p>
  );
}

function Rules({ rules, study, path, issues, onChange }: {
  rules: Rule[];
  study?: boolean;
  path: string;
  issues: Issue[];
  onChange(rules: Rule[]): void;
}) {
  const attributes: Attribute[] = study ? ['ModalitiesInStudy'] : ['Modality', 'SeriesDescription'];
  return <>
    <Errors issues={issues} path={path} />
    {rules.map((rule, index) => {
      const field = `${path}[${index}]`;
      const change = (patch: Partial<Rule>) => onChange(rules.map((item, i) =>
        i === index ? { ...item, ...patch } : item
      ));
      return <fieldset key={index}>
        <legend>Rule {index + 1}</legend>
        <label>Attribute
          <select value={rule.attribute} onChange={event => {
            const attribute = event.target.value as Attribute;
            change({ attribute, operator: operators[attribute][0], value: '' });
          }}>
            {attributes.map(attribute => <option key={attribute} value={attribute}>{labels[attribute]}</option>)}
          </select>
        </label>
        <Errors issues={issues} path={field + '.attribute'} />
        <label>Operator
          <select value={rule.operator} onChange={event => change({ operator: event.target.value as Rule['operator'] })}>
            {operators[rule.attribute].map(operator => <option key={operator} value={operator}>{operatorLabels[operator]}</option>)}
          </select>
        </label>
        <Errors issues={issues} path={field + '.operator'} />
        <label>Value
          <input value={rule.value} maxLength={256}
            aria-invalid={issues.some(issue => issue.path === field + '.value')}
            onChange={event => change({ value: event.target.value })} />
        </label>
        <Errors issues={issues} path={field + '.value'} />
        <div className="hpe-row">
          <label>Weight
            <input type="number" min={1} max={100} step={1}
              value={Number.isFinite(rule.weight) ? rule.weight : ''}
              aria-invalid={issues.some(issue => issue.path === field + '.weight')}
              onChange={event => change({ weight: event.target.valueAsNumber })} />
          </label>
          <label className="hpe-inline">
            <input type="checkbox" checked={rule.required}
              onChange={event => change({ required: event.target.checked })} /> Required
          </label>
        </div>
        <Errors issues={issues} path={field + '.weight'} />
        <button type="button" onClick={() => onChange(rules.filter((_, i) => i !== index))}>Remove rule</button>
      </fieldset>;
    })}
    <button type="button" disabled={rules.length >= 20} onClick={() => onChange([...rules, {
      attribute: attributes[0], operator: operators[attributes[0]][0], value: '', weight: 1, required: true,
    }])}>Add rule</button>
  </>;
}

export function Panel({ preview }: { preview?: PreviewSession }) {
  const [history, setHistory] = useState<History>(() => ({ past: [], current: blankDraft(), future: [] }));
  const draft = history.current;
  const [selection, setSelection] = useState<number[]>([]);
  const [keep, setKeep] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [dicomOpen, setDicomOpen] = useState(false);
  const [dicomLayoutOnly, setDicomLayoutOnly] = useState(false);
  const [dicomModality, setDicomModality] = useState('');
  const [dicomError, setDicomError] = useState('');
  const [validation, setValidation] = useState<'draft' | 'protocol'>();
  const [saved, setSaved] = useState<Draft[]>([]);
  const [savedId, setSavedId] = useState('');
  const [exportReview, setExportReview] = useState('');
  const [importing, setImporting] = useState(false);
  const [importText, setImportText] = useState('');
  const heading = useId();
  const previewStatus = useSyncExternalStore(preview?.subscribe ?? noSubscription, preview?.getSnapshot ?? getIdlePreview);
  const issues = validation ? validate(draft, validation === 'protocol') : [];
  const [first, second] = selection.map(index => draft.viewports[index]);
  const canMerge = first && second && mergeBounds(first, second);
  const conflict = canMerge && first.selectorId && second.selectorId && first.selectorId !== second.selectorId;

  function refreshSaved() {
    const { drafts, failed } = listDrafts(window.localStorage);
    setSaved(drafts);
    return failed.length ? ` Could not read ${failed.length} saved draft(s).` : '';
  }

  useEffect(() => {
    try {
      const warning = refreshSaved();
      if (warning) setError(warning.trim());
    } catch {
      setError('Browser draft storage is unavailable.');
    }
  }, []);

  function update(next: Draft) {
    setHistory(previous => edit(previous, next));
    setExportReview('');
    setNotice('');
    setError('');
    setKeep('');
  }

  function resetSelection() {
    setSelection([]);
    setKeep('');
  }

  function open(next: Draft) {
    update(next);
    setValidation(undefined);
    resetSelection();
  }

  function check(forProtocol: boolean) {
    setError('');
    setNotice('');
    setValidation(forProtocol ? 'protocol' : 'draft');
    if (validate(draft, forProtocol).length) {
      setError('Review the highlighted fields before continuing.');
      return false;
    }
    return true;
  }

  function save() {
    if (!check(false)) return;
    try {
      saveDraft(window.localStorage, draft);
      const warning = refreshSaved();
      setSavedId(draft.id);
      setNotice('Draft saved in this browser.' + warning);
    } catch (cause) {
      setError(`Could not save draft. ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  function download(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="hpe" aria-labelledby={heading}
    onKeyDown={event => event.stopPropagation()}
    onKeyUp={event => event.stopPropagation()}
    onKeyPress={event => event.stopPropagation()}
  >
    <h2 id={heading}>Hanging Protocol Editor</h2>
    <div className="hpe-row">
      <button type="button" onClick={() => open(blankDraft())}>New draft</button>
      <button type="button" aria-expanded={importing} onClick={() => setImporting(!importing)}>Import JSON</button>
    </div>
    {importing && <fieldset>
      <legend>Import protocol</legend>
      <label>Protocol JSON
        <textarea rows={6} maxLength={500000} value={importText} onChange={event => setImportText(event.target.value)} />
      </label>
      <button type="button" disabled={!importText.trim()} onClick={() => {
        try {
          open(importProtocol(importText));
          setImportText('');
          setImporting(false);
          setNotice('Protocol imported.');
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }}>Load protocol</button>
    </fieldset>}
    <div className="hpe-row">
      <label>Saved drafts
        <select value={savedId} onChange={event => setSavedId(event.target.value)}>
          <option value="">Select a draft</option>
          {saved.map(item => <option key={item.id} value={item.id}>{item.name} ({item.id.slice(0, 8)})</option>)}
        </select>
      </label>
      <button type="button" disabled={!savedId} onClick={() => {
        try {
          const current = listDrafts(window.localStorage).drafts.find(item => item.id === savedId);
          if (!current) throw new Error('The saved draft is unavailable.');
          open(current);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }}>Open draft</button>
    </div>
    <label>Protocol name
      <input value={draft.name} maxLength={120} aria-invalid={issues.some(issue => issue.path === 'name')}
        onChange={event => update({ ...draft, name: event.target.value })} />
    </label>
    <Errors issues={issues} path="name" />
    <p className="hpe-id">Draft ID <code>{draft.id}</code></p>
    <Errors issues={issues} path="id" />
    <div className="hpe-row">
      <button type="button" disabled={!history.past.length} onClick={() => {
        setHistory(undo); resetSelection(); setExportReview(''); setError(''); setNotice('');
      }}>Undo</button>
      <button type="button" disabled={!history.future.length} onClick={() => {
        setHistory(redo); resetSelection(); setExportReview(''); setError(''); setNotice('');
      }}>Redo</button>
    </div>

    <fieldset>
      <legend>Viewport layout</legend>
      <div className="hpe-row">
        {(['rows', 'columns'] as const).map(dimension => <label key={dimension}>
          {dimension === 'rows' ? 'Rows' : 'Columns'}
          <select value={draft[dimension]} onChange={event => {
            const dimensions = { rows: draft.rows, columns: draft.columns, [dimension]: Number(event.target.value) };
            update({ ...draft, ...dimensions, viewports: grid(dimensions.rows, dimensions.columns) });
            resetSelection();
          }}>
            {[1, 2, 3].map(size => <option key={size}>{size}</option>)}
          </select>
        </label>)}
      </div>
      <Errors issues={issues} path="grid" />
      <p>Changing the grid size resets the layout and assignments. Select two viewports that share a full edge to merge them.</p>
      <div className="hpe-grid" style={{
        gridTemplateColumns: `repeat(${draft.columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${draft.rows}, minmax(4rem, auto))`,
      }}>
        {draft.viewports.map((viewport, index) => {
          const selector = draft.selectors.find(item => item.id === viewport.selectorId);
          function toggleSelection() {
            setKeep('');
            setSelection(selected => selected.includes(index)
              ? selected.filter(i => i !== index) : [...selected.slice(-1), index]);
          }
          return <button key={`${viewport.x},${viewport.y}`} type="button"
            aria-pressed={selection.includes(index)}
            aria-label={`Viewport ${index + 1}, ${selector?.name ?? 'unassigned'}`}
            onClick={toggleSelection}
            onKeyDown={event => {
              if (event.key === ' ' || event.key === 'Enter') {
                event.preventDefault();
                if (!event.repeat) toggleSelection();
              }
            }}
            style={{ gridColumn: `${viewport.x + 1} / span ${viewport.width}`, gridRow: `${viewport.y + 1} / span ${viewport.height}` }}>
            <strong>Viewport {index + 1}</strong>
            <span>{selector?.name ?? 'Unassigned'}</span>
          </button>;
        })}
      </div>
      {selection.length === 2 && !canMerge && <p>These viewports cannot form a rectangle.</p>}
      {conflict && <label>Selector to keep
        <select value={keep} onChange={event => setKeep(event.target.value)}>
          <option value="">Choose a selector</option>
          {[first.selectorId, second.selectorId].map(id =>
            <option key={id} value={id ?? ''}>{draft.selectors.find(selector => selector.id === id)?.name}</option>
          )}
        </select>
      </label>}
      <button type="button" disabled={!canMerge || (!!conflict && !keep)} onClick={() => {
        update(merge(draft, selection[0], selection[1], conflict ? keep : undefined));
        resetSelection();
      }}>Merge selected viewports</button>
      <Errors issues={issues} path="viewports" />
      {draft.viewports.map((viewport, index) => <div key={index}>
        <label>Viewport {index + 1} selector
          <select value={viewport.selectorId ?? ''} onChange={event => {
            const selectorId = event.target.value || null;
            update({ ...draft, viewports: draft.viewports.map((item, i) => i === index ? { ...item, selectorId } : item) });
          }}>
            <option value="">Unassigned</option>
            {draft.selectors.map(selector => <option key={selector.id} value={selector.id}>{selector.name}</option>)}
          </select>
        </label>
        <Errors issues={issues} path={`viewports[${index}]`} />
        <Errors issues={issues} path={`viewports[${index}].selectorId`} />
      </div>)}
    </fieldset>

    <fieldset>
      <legend>Study eligibility</legend>
      <Rules rules={draft.studyRules} study path="studyRules" issues={issues}
        onChange={studyRules => update({ ...draft, studyRules })} />
    </fieldset>
    <fieldset>
      <legend>Display-set selectors</legend>
      <Errors issues={issues} path="selectors" />
      {draft.selectors.map((selector, index) => {
        const path = `selectors[${index}]`;
        const change = (patch: Partial<typeof selector>) => update({
          ...draft,
          selectors: draft.selectors.map(item => item.id === selector.id ? { ...item, ...patch } : item),
        });
        return <fieldset key={selector.id}>
          <legend>Selector {index + 1}</legend>
          <label>Name
            <input value={selector.name} maxLength={120} aria-invalid={issues.some(issue => issue.path === path + '.name')}
              onChange={event => change({ name: event.target.value })} />
          </label>
          <Errors issues={issues} path={path + '.name'} />
          <Errors issues={issues} path={path + '.id'} />
          <Rules rules={selector.rules} path={path + '.rules'} issues={issues} onChange={rules => change({ rules })} />
          <button type="button" onClick={() => update({
            ...draft,
            selectors: draft.selectors.filter(item => item.id !== selector.id),
            viewports: draft.viewports.map(viewport =>
              viewport.selectorId === selector.id ? { ...viewport, selectorId: null } : viewport
            ),
          })}>Remove selector</button>
        </fieldset>;
      })}
      <button type="button" disabled={draft.selectors.length >= 20} onClick={() => {
        let index = 1;
        const used = new Set(draft.selectors.flatMap(selector => [selector.name.trim().toLowerCase(), selector.id]));
        while (used.has(`selector ${index}`) || used.has(`selector-${index}`)) index++;
        update({ ...draft, selectors: [...draft.selectors, {
          id: `selector-${index}`, name: `Selector ${index}`, rules: [],
        }] });
      }}>Add selector</button>
    </fieldset>

    <div className="hpe-row">
      <button type="button" onClick={save}>Save draft</button>
      <button type="button" onClick={() => {
        if (check(true)) setExportReview(JSON.stringify(compile(draft), null, 2));
      }}>Review export</button>
      <button type="button" aria-expanded={dicomOpen} onClick={() => {
        setDicomOpen(!dicomOpen);
        setDicomError('');
      }}>Export DICOM</button>
    </div>
    {exportReview && <fieldset>
      <legend>Export review</legend>
      <p>Review rule values for identifiers before sharing the protocol.</p>
      <label>OHIF protocol JSON<textarea readOnly rows={9} value={exportReview} /></label>
      <button type="button" onClick={() => download(
        new Blob([exportReview + '\n'], { type: 'application/json' }), `${draft.id}.json`
      )}>Download JSON</button>
    </fieldset>}

    {dicomOpen && <fieldset>
      <legend>DICOM Hanging Protocol</legend>
      <p>Exports the editor layout as a single-screen DICOM Hanging Protocol for viewers that support Hanging Protocol Storage.</p>
      <label>Export content
        <select value={dicomLayoutOnly ? 'layout' : 'selectors'} onChange={event => {
          setDicomLayoutOnly(event.target.value === 'layout');
          setDicomError('');
        }}>
          <option value="selectors">Layout and required selectors</option>
          <option value="layout">Layout only</option>
        </select>
      </label>
      {dicomLayoutOnly ? <>
        <p>Every viewport will reference the same modality-based image set. Draft rules and assignments are omitted.</p>
        <label>Layout modality
          <input value={dicomModality} maxLength={16} placeholder="CT, MG, or US" onChange={event => {
            setDicomModality(event.target.value.toUpperCase());
            setDicomError('');
          }} />
        </label>
      </> : <p>Required selector rules must use Equals. Optional rules and scores are omitted. Unassigned viewports remain gaps.</p>}
      <button type="button" onClick={() => {
        setDicomError('');
        try {
          const bytes = exportDicom(draft, dicomLayoutOnly
            ? { mode: 'layout', modality: dicomModality.trim() }
            : { mode: 'selectors' });
          download(new Blob([bytes], { type: 'application/dicom' }), `${draft.id}.dcm`);
        } catch (cause) {
          setDicomError(cause instanceof Error ? cause.message : String(cause));
        }
      }}>Download DICOM</button>
      {dicomError && <p className="hpe-error" role="alert">{dicomError}</p>}
    </fieldset>}

    <fieldset>
      <legend>Manual preview</legend>
      {preview ? <>
        <p>Preview applies this draft to the open study. Test automatic selection by opening a fresh study in the configured mode.</p>
        <div className="hpe-row">
          <button type="button" disabled={previewStatus.busy} onClick={() => {
            if (check(true)) void preview.preview(draft);
          }}>Preview on this study</button>
          <button type="button" disabled={previewStatus.busy || !previewStatus.canRestore}
            onClick={() => void preview.restore()}>Restore viewer</button>
        </div>
      </> : <p>Open the Hanging Protocol Editor reference mode to preview a draft.</p>}
      <div role="status">
        {previewStatus.busy && 'Updating viewer…'}
        {previewStatus.results && <ul>
          {previewStatus.results.map(result => <li key={result.viewport}>
            Viewport {result.viewport}{result.selector ? ` (${result.selector})` : ''}{' '}
            {result.matches.length ? result.matches.map(match =>
              match.score === undefined ? match.label : `${match.label} (score ${match.score})`
            ).join(', ') : result.selector ? 'Unmatched' : 'Unassigned'}
          </li>)}
        </ul>}
      </div>
      {previewStatus.error && <p className="hpe-error" role="alert">{previewStatus.error}</p>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="hpe-error" role="alert">{error}</p>}
  </section>;
}
