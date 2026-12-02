import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [checkout, baseUrl = 'http://localhost:3000'] = process.argv.slice(2);
if (!checkout) throw new Error('Pass the pinned OHIF checkout and optional viewer base URL.');
const require = createRequire(resolve(checkout, 'package.json'));
const { chromium } = require('@playwright/test');
const { DicomMessage, DicomMetaDictionary } = require('dcmjs').data;
const browser = await chromium.launch({
  executablePath: process.env.HPE_CHROMIUM || undefined,
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
page.setDefaultTimeout(20_000);
const pageErrors = [];
page.on('pageerror', error => { pageErrors.push(error.message); });
const sample = JSON.parse(readFileSync(new URL('../examples/installation-extension/protocol.json', import.meta.url)));
const breast = JSON.parse(readFileSync(new URL('../examples/fixtures/breast-protocol.json', import.meta.url)));
const fixtures = JSON.parse(readFileSync(new URL('../examples/fixtures/studies.json', import.meta.url)));
const merged = sample.stages[0].viewportStructure.properties.layoutOptions;
const expected = ['Axial preferred', 'Coronal', 'Sagittal'];

const urlFor = (fixture, manual) => {
  const url = new URL('/hanging-protocol-editor/dicomjson', baseUrl);
  url.searchParams.set('url', `/hpe-fixtures/${fixture}.json`);
  url.searchParams.set('hpeTest', '1');
  if (manual) url.searchParams.set('hangingProtocolId', 'default');
  return url.href;
};

async function current() {
  return page.evaluate(() => {
    const { hangingProtocolService: hp, viewportGridService: grid, displaySetService: sets } = window.hpeTest.services;
    const state = grid.getState();
    return {
      protocol: hp.getState(),
      layout: state.layout,
      activeViewportId: state.activeViewportId,
      viewports: [...state.viewports].map(([id, v]) => ({
        id,
        rect: { x: v.x, y: v.y, width: v.width, height: v.height },
        uids: v.displaySetInstanceUIDs,
        labels: v.displaySetInstanceUIDs.map(uid => sets.getDisplaySetByUID(uid)?.SeriesDescription),
        modalities: v.displaySetInstanceUIDs.map(uid => sets.getDisplaySetByUID(uid)?.Modality),
      })),
      eligible: hp.getProtocols().map(protocol => protocol.id),
    };
  });
}

async function until(read, message) {
  const deadline = Date.now() + 15_000;
  do {
    if (await read()) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function open(fixture, manual, sameSession = false) {
  const url = urlFor(fixture, manual);
  if (sameSession) {
    await page.evaluate(next => {
      const state = { idx: (history.state?.idx ?? 0) + 1 };
      history.pushState(state, '', next);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    }, url);
  } else {
    await page.goto(url);
  }
  await page.getByRole('heading', { name: 'Hanging Protocol Editor' }).waitFor();
  const confirmation = page.getByRole('button', { name: 'Confirm and hide' });
  if (await confirmation.isVisible()) await confirmation.click();
  const studyId = `1.2.826.0.1.3680043.10.5432.${fixtures.find(study => study.file === fixture).id}`;
  await page.waitForFunction(expectedStudy => {
    const { hangingProtocolService, viewportGridService } = window.hpeTest.services;
    return hangingProtocolService.getState()?.activeStudyUID === expectedStudy
      && [...viewportGridService.getState().viewports.values()].some(v => v.displaySetInstanceUIDs.length);
  }, studyId);
}

function verifyLayout(state, labels) {
  assert.equal(state.layout.numRows, 2);
  assert.equal(state.layout.numCols, 2);
  assert.deepEqual(state.viewports.map(viewport => viewport.rect), merged);
  assert.deepEqual(state.viewports.map(viewport => viewport.labels), labels.map(label => label ? [label] : []));
}

async function loadProtocol(value) {
  await page.getByRole('button', { name: 'Import JSON' }).click();
  await page.getByLabel('Protocol JSON', { exact: true }).fill(JSON.stringify(value));
  await page.getByRole('button', { name: 'Load protocol' }).click();
}

try {
  await open('complete', true);
  console.log('Opened complete synthetic study.');
  // Change a viewport assignment through the actual viewer service before previewing.
  await page.evaluate(() => {
    const { viewportGridService: grid, displaySetService: sets } = window.hpeTest.services;
    const first = grid.getState().activeViewportId;
    const coronal = sets.getActiveDisplaySets().find(set => set.SeriesDescription === 'Coronal');
    return grid.setDisplaySetsForViewports([{ viewportId: first, displaySetInstanceUIDs: [coronal.displaySetInstanceUID] }]);
  });
  await until(async () => (await current()).viewports.some(viewport => viewport.labels.includes('Coronal')),
    'Manual display-set assignment did not apply.');
  const original = await current();
  assert.equal(original.protocol.protocolId, 'default');
  assert.deepEqual(original.viewports.find(viewport => viewport.id === original.activeViewportId).labels, ['Coronal']);

  const unmerged = structuredClone(sample);
  delete unmerged.stages[0].viewportStructure.properties.layoutOptions;
  unmerged.stages[0].viewports.splice(1, 0, { viewportOptions: { viewportType: 'stack' }, displaySets: [] });
  await loadProtocol(unmerged);
  for (const name of ['Viewport 1, axial', 'Viewport 2, unassigned']) {
    const viewport = page.getByRole('button', { name, exact: true });
    await viewport.press('Space');
    assert.equal(await viewport.getAttribute('aria-pressed'), 'true');
  }
  const merge = page.getByRole('button', { name: 'Merge selected viewports' });
  assert.ok(await merge.isEnabled());
  await merge.press('Enter');

  const preview = page.getByRole('button', { name: 'Preview on this study' });
  await preview.click();
  await page.getByText(/CT · Axial preferred \(score 12\)/).waitFor();
  const applied = await current();
  verifyLayout(applied, expected);
  assert.ok(applied.protocol.protocolId.startsWith('abtx.hp-preview.'));
  assert.ok(!applied.eligible.includes(applied.protocol.protocolId));
  await preview.click();
  await until(async () => (await current()).viewports[0].id !== applied.viewports[0].id, 'Repeat preview did not apply.');
  await page.getByRole('button', { name: 'Restore viewer' }).click();
  await until(async () => (await current()).protocol.protocolId === 'default', 'Original protocol was not restored.');
  assert.deepEqual(await current(), original);
  console.log('Verified preview, repetition, and manual assignment restoration.');

  // Fail after the host has changed the protocol, exercising rollback from a partially applied operation.
  await page.evaluate(() => {
    const hp = window.hpeTest.services.hangingProtocolService;
    const originalRun = hp.run;
    hp.run = function (...args) {
      hp.run = originalRun;
      originalRun.apply(this, args);
      throw new Error('Synthetic acceptance-test apply failure');
    };
  });
  await preview.click();
  await page.getByText('OHIF could not apply the preview.', { exact: true }).waitFor();
  assert.deepEqual(await current(), original);

  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await page.getByText('Draft saved in this browser.').waitFor();
  await preview.click();
  await page.getByText(/CT · Axial preferred \(score 12\)/).waitFor();
  await open('missing', true, true);
  assert.ok(await page.getByRole('button', { name: 'Restore viewer' }).isDisabled());
  console.log('Opened synthetic study with a missing required match.');
  await page.getByLabel('Saved drafts').selectOption('synthetic-ct');
  await page.getByRole('button', { name: 'Open draft' }).click();
  await preview.click();
  await page.getByText(/Viewport 3 \(sagittal\) Unmatched/).waitFor();
  verifyLayout(await current(), expected.slice(0, 2).concat(null));

  await page.getByRole('button', { name: 'Review export' }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const download = await downloaded;
  assert.deepEqual(JSON.parse(readFileSync(await download.path(), 'utf8')), sample);

  await open('complete', false);
  const automatic = await current();
  assert.equal(automatic.protocol.protocolId, sample.id);
  verifyLayout(automatic, expected);
  await open('missing', false);
  assert.equal((await current()).protocol.protocolId, sample.id);
  verifyLayout(await current(), expected.slice(0, 2).concat(null));
  await open('breast', true);
  await loadProtocol(breast);
  await preview.click();
  await page.getByText(/US · Breast color Doppler/).waitFor();
  const breastState = await current();
  verifyLayout(breastState, ['Mammogram CC', 'Breast B-mode', 'Breast color Doppler']);
  assert.deepEqual(breastState.viewports.map(viewport => viewport.modalities), [['MG'], ['US'], ['US']]);

  await page.waitForFunction(() => {
    const { cornerstoneViewportService, viewportGridService } = window.hpeTest.services;
    const viewports = [...viewportGridService.getState().viewports.keys()];
    return viewports.length === 3 && viewports.every(id => {
      const image = cornerstoneViewportService.getCornerstoneViewport(id)?.getImageData();
      return image?.dimensions?.[0] === 64 && image.dimensions[1] === 64;
    });
  });
  const dopplerColors = await page.evaluate(viewportId => {
    const { cornerstoneViewportService } = window.hpeTest.services;
    const { scalarData, dimensions } = cornerstoneViewportService.getCornerstoneViewport(viewportId).getImageData();
    const components = scalarData.length / (dimensions[0] * dimensions[1]);
    const pixel = (x, y) => Array.from(scalarData.slice(
      (y * dimensions[0] + x) * components,
      (y * dimensions[0] + x) * components + 3
    ));
    return [pixel(28, 35), pixel(34, 35)];
  }, breastState.viewports[2].id);
  assert.deepEqual(dopplerColors, [[230, 45, 30], [35, 105, 235]]);
  await page.getByRole('button', { name: 'Export DICOM', exact: true }).click();
  const dicomDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download DICOM' }).click();
  const dicomFile = await dicomDownload;
  assert.equal(dicomFile.suggestedFilename(), 'synthetic-breast.dcm');
  const bytes = Uint8Array.from(readFileSync(await dicomFile.path()));
  const { dict, meta } = DicomMessage.readFile(bytes.buffer);
  const dataset = DicomMetaDictionary.naturalizeDataset(dict);
  const fileMeta = DicomMetaDictionary.naturalizeDataset(meta);
  assert.equal(dataset.SOPClassUID, '1.2.840.10008.5.1.4.38.1');
  assert.equal(fileMeta.MediaStorageSOPClassUID, dataset.SOPClassUID);
  assert.equal(fileMeta.MediaStorageSOPInstanceUID, dataset.SOPInstanceUID);
  assert.equal(fileMeta.TransferSyntaxUID, '1.2.840.10008.1.2.1');
  assert.deepEqual(dataset.HangingProtocolDefinitionSequence.map(item => item.Modality), ['MG', 'US']);
  assert.deepEqual(dataset.ImageSetsSequence.map(set => set.ImageSetSelectorSequence.map(
    rule => [rule.SelectorAttribute, rule.SelectorCSValue ?? rule.SelectorLOValue]
  )), [
    [[0x00080060, 'MG'], [0x0008103e, 'Mammogram CC']],
    [[0x00080060, 'US'], [0x0008103e, 'Breast B-mode']],
    [[0x00080060, 'US'], [0x0008103e, 'Breast color Doppler']],
  ]);
  assert.deepEqual(dataset.DisplaySetsSequence.map(display => [
    display.ImageSetNumber, display.ImageBoxesSequence[0].DisplayEnvironmentSpatialPosition,
  ]), [[1, [0, 1, 1, 0.5]], [2, [0, 0.5, 0.5, 0]], [3, [0.5, 0.5, 1, 0]]]);
  for (const key of ['PatientID', 'StudyInstanceUID', 'SeriesInstanceUID', 'PixelData']) {
    assert.ok(!(key in dataset), key);
  }

  await page.getByLabel('Export content').selectOption('layout');
  await page.getByLabel('Layout modality').fill('MG');
  const layoutDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download DICOM' }).click();
  const layoutBytes = Uint8Array.from(readFileSync(await (await layoutDownload).path()));
  const layoutDataset = DicomMetaDictionary.naturalizeDataset(DicomMessage.readFile(layoutBytes.buffer).dict);
  assert.equal(layoutDataset.ImageSetsSequence.length, 1);
  assert.equal(layoutDataset.ImageSetsSequence[0].ImageSetSelectorSequence[0].SelectorCSValue, 'MG');
  assert.deepEqual(layoutDataset.DisplaySetsSequence.map(display => display.ImageSetNumber), [1, 1, 1]);
  assert.notEqual(layoutDataset.SOPInstanceUID, dataset.SOPInstanceUID);
  console.log('OHIF viewer acceptance checks passed.');
} catch (error) {
  console.error('Viewer URL:', page.url());
  if (pageErrors.length) console.error('Browser errors:', pageErrors.slice(-10));
  console.error('Viewer text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 4000));
  throw error;
} finally {
  await browser.close();
}
