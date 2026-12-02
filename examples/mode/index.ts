import longitudinal from '@ohif/mode-longitudinal';
import { enableReferencePreview, id as editorId, panelId } from '@abtx-248/ohif-hanging-protocol-editor';

const id = '@abtx-248/ohif-hanging-protocol-editor-mode';
const extensionDependencies = { ...longitudinal.extensionDependencies, [editorId]: '0.1.0' };

export default {
  id,
  extensionDependencies,
  modeFactory({ modeConfiguration }) {
    const base = longitudinal.modeFactory({ modeConfiguration: undefined });
    return {
      ...base,
      id,
      displayName: 'Hanging Protocol Editor',
      routeName: 'hanging-protocol-editor',
      extensions: extensionDependencies,
      // An array tells OHIF to run automatic selection. Keep default as the fallback.
      hangingProtocol: modeConfiguration?.hangingProtocol ?? ['default'],
      onModeEnter(host) {
        base.onModeEnter(host);
        enableReferencePreview(host);
      },
      routes: base.routes.map(route => ({
        ...route,
        path: 'hanging-protocol-editor',
        layoutTemplate: (...args) => {
          const layout = route.layoutTemplate(...args);
          return {
            ...layout,
            props: {
              ...layout.props,
              rightPanels: [panelId, ...layout.props.rightPanels],
              rightPanelClosed: false,
              rightPanelResizable: true,
            },
          };
        },
      })),
    };
  },
};
