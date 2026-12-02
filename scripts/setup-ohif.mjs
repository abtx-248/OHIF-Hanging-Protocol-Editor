import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [checkout, flag] = process.argv.slice(2);
if (!checkout || (flag && flag !== '--install-sample')) {
  throw new Error('Usage: node scripts/setup-ohif.mjs <OHIF checkout> [--install-sample]');
}
const host = resolve(checkout);
const repo = fileURLToPath(new URL('../', import.meta.url));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: host, encoding: 'utf8' }).trim();
if (revision !== '522531cc5c97ed05470f55a7a8f6571d9a512bd4') {
  throw new Error('Check out OHIF Viewers v3.11.0 before running this script.');
}
const editor = '@abtx-248/ohif-hanging-protocol-editor';
const mode = '@abtx-248/ohif-hanging-protocol-editor-mode';
const example = '@abtx-248/ohif-hanging-protocol-example';
const install = flag === '--install-sample';

function copyPackage(source, target, files) {
  const destination = join(host, target);
  mkdirSync(destination, { recursive: true });
  for (const file of files) cpSync(join(repo, source, file), join(destination, file), { recursive: true });
}

copyPackage('.', 'extensions/abtx-hanging-protocol-editor', ['package.json', 'src']);
copyPackage('examples/mode', 'modes/abtx-hanging-protocol-editor', ['package.json', 'index.ts']);
copyPackage('examples/installation-extension', 'extensions/abtx-hanging-protocol-example', [
  'package.json', 'index.ts', 'protocol.json',
]);

const app = join(host, 'platform/app');
const pluginPath = join(app, 'pluginConfig.json');
const plugins = JSON.parse(readFileSync(pluginPath, 'utf8'));
const upsert = (list, name, enabled) => [
  ...list.filter(item => (item.packageName ?? item) !== name),
  ...(enabled ? [{ packageName: name }] : []),
];
plugins.extensions = upsert(upsert(plugins.extensions, editor, true), example, true);
plugins.modes = upsert(plugins.modes, mode, true);
writeFileSync(pluginPath, JSON.stringify(plugins, null, 2) + '\n');

const fixtureDir = join(app, 'public/hpe-fixtures');
execFileSync(process.execPath, [join(repo, 'scripts/generate-fixtures.mjs'), fixtureDir]);
const protocols = ['default'];
if (install) {
  const protocol = JSON.parse(readFileSync(join(repo, 'examples/installation-extension/protocol.json'), 'utf8'));
  protocols.push(protocol.id);
}
const config = {
  routerBasename: '/',
  showStudyList: false,
  extensions: [],
  modes: [],
  modesConfiguration: { [mode]: { hangingProtocol: protocols } },
  defaultDataSourceName: 'dicomjson',
  hangingProtocolEditorInstallSample: install,
  dataSources: [{
    namespace: example + '.dataSourcesModule.fixtureJson',
    sourceName: 'dicomjson',
    configuration: { friendlyName: 'Synthetic fixture JSON', name: 'json' },
  }],
};
writeFileSync(join(app, 'public/config/hpe-reference.js'),
  `window.config = ({ servicesManager }) => {
  if (new URLSearchParams(location.search).has('hpeTest')) {
    window.hpeTest = servicesManager;
  }
  return ${JSON.stringify(config, null, 2)};
};
`);
