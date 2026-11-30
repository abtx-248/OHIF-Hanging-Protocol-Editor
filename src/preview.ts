import { compile } from './codec.ts';
import { previewPrefix } from './model.ts';
import type { Draft, Rect } from './model.ts';

type Protocol = ReturnType<typeof compile>;
type HpState = { protocolId: string; stageIndex: number; activeStudyUID?: string };
type GridViewport = Rect & { displaySetInstanceUIDs: string[] };
type GridState = {
  layout: { numRows: number; numCols: number; layoutType?: string };
  viewports: Map<string, GridViewport>;
  activeViewportId: string | null;
};
type HostMatch = { displaySetInstanceUID?: string; matchingScore?: number };

export type Host = {
  servicesManager: {
    services: {
      hangingProtocolService: {
        EVENTS: { PROTOCOL_CHANGED: string; PROTOCOL_RESTORED: string };
        subscribe(event: string, callback: () => void): { unsubscribe(): void };
        getState(): HpState | undefined;
        getActiveProtocol(): { activeStudy?: { StudyInstanceUID: string } };
        getProtocols(): { id: string }[];
        getProtocolById(id: string): { id: string } | undefined;
        addProtocol(id: string, protocol: Protocol): void;
        setProtocol(id: string, options: { stageIndex: number; restoreProtocol: boolean }): void;
        getMatchDetails(): {
          displaySetMatchDetails: Map<string, (HostMatch & { matchingScores?: HostMatch[] }) | undefined>;
        };
      };
      viewportGridService: { getState(): GridState; set(state: GridState): void };
      displaySetService: { getDisplaySetByUID(id: string): { SeriesDescription?: string; Modality?: string } | undefined };
    };
  };
  commandsManager: { runCommand(name: string, args: object): unknown };
};

type Result = {
  viewport: number;
  selector: string | null;
  matches: { label: string; score?: number }[];
};

type Status = {
  busy: boolean;
  canRestore: boolean;
  results?: Result[];
  error?: string;
};

const idle: Status = { busy: false, canRestore: false };
const previewId = previewPrefix + 'reference';
const services = new WeakMap<Host['servicesManager'], PreviewSession>();
const activationListeners = new WeakMap<Host['servicesManager'], Set<() => void>>();
const ownedRegistrations = new WeakSet<Host['servicesManager']>();
let application = 0;

function sameGrid(a: GridState, b: GridState) {
  return a.activeViewportId === b.activeViewportId
    && a.layout.numRows === b.layout.numRows && a.layout.numCols === b.layout.numCols
    && a.layout.layoutType === b.layout.layoutType && a.viewports.size === b.viewports.size
    && [...b.viewports].every(([id, viewport]) => {
      const actual = a.viewports.get(id);
      return actual && sameBounds(actual, viewport)
        && actual.displaySetInstanceUIDs.length === viewport.displaySetInstanceUIDs.length
        && actual.displaySetInstanceUIDs.every((uid, index) => uid === viewport.displaySetInstanceUIDs[index]);
    });
}

function sameBounds(a: Rect, b: Rect) {
  return (['x', 'y', 'width', 'height'] as const).every(key => Math.abs(a[key] - b[key]) < 0.00001);
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class PreviewSession {
  private status: Status = idle;
  private listeners = new Set<() => void>();
  private original?: { hp: HpState; grid: GridState };
  private subscriptions: { unsubscribe(): void }[];
  private revision = 0;
  private disposed = false;
  private applying = false;

  private host: Host;

  constructor(host: Host) {
    this.host = host;
    const { hangingProtocolService: hp } = host.servicesManager.services;
    this.subscriptions = [hp.EVENTS.PROTOCOL_CHANGED, hp.EVENTS.PROTOCOL_RESTORED].map(event =>
      hp.subscribe(event, () => {
        const current = hp.getState();
        const study = hp.getActiveProtocol().activeStudy?.StudyInstanceUID;
        if (this.original && (study !== this.original.hp.activeStudyUID
          || (!this.applying && current?.protocolId !== previewId))) {
          this.invalidate();
        }
      })
    );
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = () => this.status;

  private update(status: Status) {
    this.status = status;
    this.listeners.forEach(listener => listener());
  }

  private invalidate() {
    this.revision++;
    this.original = undefined;
    this.update(idle);
  }

  dispose() {
    this.disposed = true;
    this.subscriptions.forEach(subscription => subscription.unsubscribe());
    this.invalidate();
    this.listeners.clear();
  }

  private contextIsCurrent(revision: number) {
    return !this.disposed && this.revision === revision && this.original !== undefined
      && this.host.servicesManager.services.hangingProtocolService
        .getActiveProtocol().activeStudy?.StudyInstanceUID === this.original.hp.activeStudyUID;
  }

  private async waitFor<T>(revision: number, read: () => T | undefined): Promise<T> {
    const deadline = performance.now() + 3000;
    do {
      if (!this.contextIsCurrent(revision)) throw new Error('The study or mode changed.');
      const result = read();
      if (result !== undefined) return result;
      await new Promise(resolve => setTimeout(resolve, 32));
    } while (performance.now() < deadline);
    throw new Error('OHIF did not confirm the expected viewport layout.');
  }

  private async restoreOriginal(revision: number) {
    const { hangingProtocolService: hp, viewportGridService: grid } = this.host.servicesManager.services;
    const original = this.original;
    if (!original || !this.contextIsCurrent(revision)) return;
    this.applying = true;
    try {
      // Use OHIF's restoration event and then restore the captured grid, including manual assignments.
      hp.setProtocol(original.hp.protocolId, { stageIndex: original.hp.stageIndex, restoreProtocol: true });
      if (!this.contextIsCurrent(revision)) return;
      const active = hp.getState();
      if (active?.protocolId !== original.hp.protocolId || active.stageIndex !== original.hp.stageIndex) {
        throw new Error('OHIF did not restore the previous protocol and stage.');
      }
      grid.set(original.grid);
      await this.waitFor(revision, () => sameGrid(grid.getState(), original.grid) ? true : undefined);
      if (this.contextIsCurrent(revision)) this.original = undefined;
    } finally {
      this.applying = false;
    }
  }

  async preview(draft: Draft) {
    if (this.disposed || this.status.busy) return;
    const {
      hangingProtocolService: hp, viewportGridService: grid, displaySetService: displaySets,
    } = this.host.servicesManager.services;
    const revision = this.revision;
    this.update({ busy: true, canRestore: !!this.original });
    let attemptedApply = false;
    try {
      const active = hp.getState();
      const currentGrid = grid.getState();
      if (!active?.activeStudyUID || !currentGrid?.viewports.size) {
        throw new Error('Wait for the study and its viewports to finish loading.');
      }
      const eligible = hp.getProtocols();
      if (!eligible.length || eligible.some(protocol => protocol.id === previewId)) {
        throw new Error('The reference mode must keep preview outside automatic selection.');
      }
      if (!ownedRegistrations.has(this.host.servicesManager)) {
        let found;
        try {
          found = hp.getProtocolById(previewId);
        } catch (error) {
          if (message(error) !== `No protocol ${previewId} found`) throw error;
        }
        if (found) throw new Error('The preview protocol ID is already registered.');
      }
      const protocol = compile(draft, previewId, 'preview-');
      // Preview is intentionally ineligible even if a subsequent mode uses all registered protocols.
      protocol.protocolMatchingRules = [];
      const viewportNamespace = `hp-preview-${++application}-`;
      protocol.stages[0].viewports.forEach((viewport, index) => {
        viewport.viewportOptions.viewportId = viewportNamespace + index;
      });
      this.original ??= {
        hp: { ...active },
        grid: {
          ...currentGrid,
          layout: { ...currentGrid.layout },
          viewports: new Map([...currentGrid.viewports].map(([id, viewport]) => [
            id, { ...viewport, displaySetInstanceUIDs: [...viewport.displaySetInstanceUIDs] },
          ])),
        },
      };
      hp.addProtocol(previewId, protocol);
      ownedRegistrations.add(this.host.servicesManager);
      if (hp.getProtocols().some(candidate => candidate.id === previewId)) {
        throw new Error('The reference mode must keep preview outside automatic selection.');
      }
      attemptedApply = true;
      this.applying = true;
      try {
        // In 3.11 reset re-runs matching against active display sets and bypasses saved selector overrides.
        const result = this.host.commandsManager.runCommand('setHangingProtocol', {
          protocolId: previewId, activeStudyUID: active.activeStudyUID, reset: true,
        });
        if (result !== true || hp.getState()?.protocolId !== previewId) {
          throw new Error('OHIF could not apply the preview.');
        }
      } finally {
        this.applying = false;
      }
      const expected = protocol.stages[0].viewportStructure.properties;
      const results = await this.waitFor(revision, () => {
        const state = grid.getState();
        if (hp.getState()?.protocolId !== previewId || state.viewports.size !== expected.layoutOptions.length
          || state.layout.numRows !== expected.rows || state.layout.numCols !== expected.columns) return;
        const matches = hp.getMatchDetails().displaySetMatchDetails;
        const viewports = expected.layoutOptions.map((bounds, index) => {
          const viewport = state.viewports.get(viewportNamespace + index);
          return viewport && sameBounds(bounds, viewport) ? viewport : undefined;
        });
        if (viewports.some(viewport => !viewport)) return;
        return viewports.map((viewport, index) => {
          const selector = draft.selectors.find(item => item.id === draft.viewports[index].selectorId);
          const best = selector && matches.get('preview-' + selector.id);
          return {
            viewport: index + 1,
            selector: selector?.name ?? null,
            matches: viewport!.displaySetInstanceUIDs.filter(Boolean).map((uid, matchIndex) => {
              const set = displaySets.getDisplaySetByUID(uid);
              const score = (best?.matchingScores?.find(candidate => candidate.displaySetInstanceUID === uid)
                ?? (best?.displaySetInstanceUID === uid ? best : undefined))?.matchingScore;
              return {
                label: [set?.Modality, set?.SeriesDescription].filter(Boolean).join(' · ')
                  || `Display set ${matchIndex + 1}`,
                score,
              };
            }),
          };
        });
      });
      if (this.contextIsCurrent(revision)) this.update({ busy: false, canRestore: true, results });
    } catch (error) {
      if (this.revision !== revision || this.disposed) return;
      let failure = message(error);
      if (attemptedApply) {
        try {
          await this.restoreOriginal(revision);
        } catch (restoreError) {
          failure += ' Restore failed. ' + message(restoreError);
        }
      } else if (hp.getState()?.protocolId !== previewId) {
        this.original = undefined;
      }
      if (this.revision === revision) this.update({ busy: false, canRestore: !!this.original, error: failure });
    }
  }

  async restore() {
    if (this.disposed || this.status.busy || !this.original) return;
    const revision = this.revision;
    this.update({ ...this.status, busy: true });
    try {
      await this.restoreOriginal(revision);
      if (revision === this.revision) this.update(idle);
    } catch (error) {
      if (revision === this.revision) this.update({ busy: false, canRestore: !!this.original, error: message(error) });
    }
  }
}

export function enableReferencePreview(host: Host) {
  const manager = host.servicesManager;
  services.get(manager)?.dispose();
  services.set(manager, new PreviewSession(host));
  activationListeners.get(manager)?.forEach(listener => listener());
}

export function disableReferencePreview(manager: Host['servicesManager']) {
  const session = services.get(manager);
  services.delete(manager);
  session?.dispose();
  activationListeners.get(manager)?.forEach(listener => listener());
}

export function subscribeReferencePreview(manager: Host['servicesManager'], listener: () => void) {
  const listeners = activationListeners.get(manager) ?? new Set();
  activationListeners.set(manager, listeners);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getPreview(manager: Host['servicesManager']) {
  return services.get(manager);
}

export const getIdlePreview = () => idle;
