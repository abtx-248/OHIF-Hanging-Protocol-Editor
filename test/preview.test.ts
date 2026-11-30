import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readDraft } from '../src/codec.ts';
import { PreviewSession } from '../src/preview.ts';
import type { Host } from '../src/preview.ts';

const sample = readDraft(readFileSync(new URL('../examples/fixtures/sample-draft.json', import.meta.url), 'utf8'));
type Services = Host['servicesManager']['services'];
type Protocol = Parameters<Services['hangingProtocolService']['addProtocol']>[1];
type Grid = ReturnType<Services['viewportGridService']['getState']>;

function viewer() {
  const initial: Grid = {
    layout: { numRows: 1, numCols: 1, layoutType: 'grid' },
    activeViewportId: 'old',
    viewports: new Map([['old', { x: 0, y: 0, width: 1, height: 1, displaySetInstanceUIDs: ['manual'] }]]),
  };
  let grid = initial;
  let activeStudyUID = 'study';
  let activeProtocol: string | undefined = 'default';
  let stageIndex = 1;
  let registered: Protocol | undefined;
  let applyCount = 0;
  let behavior: 'normal' | 'fail' | 'wait' = 'normal';
  const listeners = new Map<string, Set<() => void>>();
  const emit = (event: string) => listeners.get(event)?.forEach(listener => listener());
  const host: Host = {
    servicesManager: { services: {
      hangingProtocolService: {
        EVENTS: { PROTOCOL_CHANGED: 'changed', PROTOCOL_RESTORED: 'restored' },
        subscribe(event, callback) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(callback);
          return { unsubscribe: () => { listeners.get(event)!.delete(callback); } };
        },
        getState: () => activeProtocol ? { protocolId: activeProtocol, stageIndex, activeStudyUID } : undefined,
        getActiveProtocol: () => ({ activeStudy: { StudyInstanceUID: activeStudyUID } }),
        getProtocols: () => [{ id: 'default' }],
        getProtocolById(id) {
          if (registered?.id === id) return registered;
          throw new Error(`No protocol ${id} found`);
        },
        addProtocol(id, protocol) {
          assert.equal(id, protocol.id);
          assert.deepEqual(protocol.protocolMatchingRules, []);
          registered = protocol;
        },
        setProtocol(id, options) {
          activeProtocol = id;
          stageIndex = options.stageIndex;
          assert.equal(options.restoreProtocol, true);
          emit('restored');
        },
        getMatchDetails: () => ({
          displaySetMatchDetails: new Map([['preview-axial', { displaySetInstanceUID: 'ax', matchingScore: 12 }]]),
        }),
      },
      viewportGridService: { getState: () => grid, set: state => { grid = state; } },
      displaySetService: { getDisplaySetByUID: id => ({ Modality: 'CT', SeriesDescription: id }) },
    } },
    commandsManager: {
      runCommand(name, args) {
        assert.equal(name, 'setHangingProtocol');
        assert.equal('reset' in args && args.reset, true);
        assert.ok(registered);
        applyCount++;
        if (behavior === 'fail') {
          activeProtocol = undefined;
          grid = { ...initial, viewports: new Map() };
          return false;
        }
        const { id, stages: [stage] } = registered;
        const { rows, columns, layoutOptions } = stage.viewportStructure.properties;
        activeProtocol = id;
        stageIndex = 0;
        if (behavior !== 'wait') {
          grid = {
            layout: { numRows: rows, numCols: columns, layoutType: 'grid' },
            activeViewportId: stage.viewports[0].viewportOptions.viewportId,
            viewports: new Map(stage.viewports.map(({ viewportOptions }, index) => [
              viewportOptions.viewportId, { ...layoutOptions[index], displaySetInstanceUIDs: index ? [] : ['ax'] },
            ])),
          };
        }
        emit('changed');
        return true;
      },
    },
  };
  return {
    host, initial, grid: () => grid, state: host.servicesManager.services.hangingProtocolService.getState,
    applyCount: () => applyCount,
    behavior: (next: typeof behavior) => { behavior = next; },
    switchStudy() {
      activeStudyUID = 'new-study';
      activeProtocol = 'default';
      emit('changed');
    },
    subscriptionCount: () => [...listeners.values()].reduce((sum, items) => sum + items.size, 0),
  };
}

test('previews repeated edits, reports host assignments and restores the original snapshot', async () => {
  const mock = viewer();
  const session = new PreviewSession(mock.host);
  await session.preview(sample);
  assert.deepEqual(session.getSnapshot().results?.map(result => result.matches), [
    [{ label: 'CT · ax', score: 12 }], [], [],
  ]);
  const firstPreview = mock.grid();
  await session.preview(sample);
  assert.notEqual(firstPreview.activeViewportId, mock.grid().activeViewportId);
  assert.equal(mock.applyCount(), 2);
  await session.restore();
  assert.deepEqual(mock.state(), { protocolId: 'default', stageIndex: 1, activeStudyUID: 'study' });
  assert.deepEqual(mock.grid(), mock.initial);
  assert.equal(session.getSnapshot().canRestore, false);
  session.dispose();
  assert.equal(mock.subscriptionCount(), 0);
});

test('restores the prior grid when application clears the protocol before failing', async () => {
  const mock = viewer();
  mock.behavior('fail');
  const session = new PreviewSession(mock.host);
  await session.preview(sample);
  assert.equal(mock.state()?.protocolId, 'default');
  assert.deepEqual(mock.grid(), mock.initial);
  assert.match(session.getSnapshot().error ?? '', /could not apply/);
  assert.equal(session.getSnapshot().canRestore, false);
  session.dispose();
});

test('serializes actions and discards a pending session when the active study changes', async () => {
  const mock = viewer();
  mock.behavior('wait');
  const session = new PreviewSession(mock.host);
  const pending = session.preview(sample);
  await session.preview(sample);
  await session.restore();
  assert.equal(mock.applyCount(), 1);
  mock.switchStudy();
  await pending;
  assert.equal(session.getSnapshot().results, undefined);
  assert.equal(session.getSnapshot().canRestore, false);
  assert.equal(mock.state()?.activeStudyUID, 'new-study');
  session.dispose();
});
