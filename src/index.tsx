import React, { useSyncExternalStore } from 'react';
import { Panel } from './Panel.tsx';
import { disableReferencePreview, getPreview, subscribeReferencePreview } from './preview.ts';
import type { Host } from './preview.ts';

export { enableReferencePreview } from './preview.ts';

export const id = '@abtx-248/ohif-hanging-protocol-editor';
export const panelId = id + '.panelModule.editor';

export default {
  id,
  getPanelModule({ servicesManager }: Host) {
    const subscribe = (listener: () => void) => subscribeReferencePreview(servicesManager, listener);
    const getSnapshot = () => getPreview(servicesManager);
    function EditorPanel() {
      const preview = useSyncExternalStore(subscribe, getSnapshot);
      return <Panel preview={preview} />;
    }
    return [{
      name: 'editor',
      iconName: 'tab-studies',
      iconLabel: 'Protocol editor',
      label: 'Hanging Protocol Editor',
      component: EditorPanel,
    }];
  },
  onModeExit({ servicesManager }: Host) {
    disableReferencePreview(servicesManager);
  },
};
