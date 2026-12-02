import defaultExtension from '@ohif/extension-default';
import protocol from './protocol.json';

const id = '@abtx-248/ohif-hanging-protocol-example';

export default {
  id,
  getDataSourcesModule() {
    const sourceModule = defaultExtension.getDataSourcesModule().find(module => module.name === 'dicomjson');
    return [{
      ...sourceModule,
      name: 'fixtureJson',
      createDataSource(...args) {
        const source = sourceModule.createDataSource(...args);
        const getImageIds = source.getImageIdsForDisplaySet.bind(source);
        source.getImageIdsForDisplaySet = displaySet => {
          // The v3.11.0 stack handler asks for image IDs before copying this field off the first image.
          if (displaySet.SeriesInstanceUID || !displaySet.instance?.SeriesInstanceUID) {
            return getImageIds(displaySet);
          }
          const withSeries = Object.create(displaySet);
          withSeries.SeriesInstanceUID = displaySet.instance.SeriesInstanceUID;
          return getImageIds(withSeries);
        };
        return source;
      },
    }];
  },
  getHangingProtocolModule({ appConfig, servicesManager }) {
    if (!appConfig.hangingProtocolEditorInstallSample) return [];
    const { hangingProtocolService } = servicesManager.services;
    let existing;
    try {
      existing = hangingProtocolService.getProtocolById(protocol.id);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== `No protocol ${protocol.id} found`) throw error;
    }
    if (existing) throw new Error(`Hanging protocol ID collision: ${protocol.id}`);
    // OHIF uses the module entry name as the registered protocol ID.
    return [{ name: protocol.id, protocol }];
  },
};
