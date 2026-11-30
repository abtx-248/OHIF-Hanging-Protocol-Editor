import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const output = process.argv[2];
if (!output) throw new Error('Pass the fixture public directory.');
mkdirSync(output, { recursive: true });
const studies = JSON.parse(readFileSync(new URL('../examples/fixtures/studies.json', import.meta.url)));
const root = '1.2.826.0.1.3680043.10.5432';
const ctStorage = '1.2.840.10008.5.1.4.1.1.2';
const transferSyntax = '1.2.840.10008.1.2.1';
const size = 64;

function unsigned(value, length = 2) {
  const buffer = Buffer.alloc(length);
  buffer.writeUIntLE(value, 0, length);
  return buffer;
}

function element(group, tag, vr, value) {
  let data = typeof value === 'string' ? Buffer.from(value, 'ascii') : value;
  if (data.length % 2) data = Buffer.concat([data, Buffer.from([vr === 'UI' || vr === 'OB' ? 0 : 32])]);
  const long = vr === 'OB' || vr === 'OW';
  return Buffer.concat([
    unsigned(group), unsigned(tag), Buffer.from(vr),
    ...(long ? [Buffer.alloc(2), unsigned(data.length, 4)] : [unsigned(data.length)]), data,
  ]);
}

function writeImage(file, metadata, seriesNumber) {
  const header = Buffer.concat([
    element(2, 1, 'OB', Buffer.from([0, 1])),
    element(2, 2, 'UI', ctStorage),
    element(2, 3, 'UI', metadata.SOPInstanceUID),
    element(2, 16, 'UI', transferSyntax),
    element(2, 18, 'UI', root),
  ]);
  const pixels = Buffer.alloc(size * size * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const signal = Math.hypot(x - 31, y - 31) < 22 ? 350 + 10 * x + 16 * seriesNumber : 0;
      pixels.writeUInt16LE(signal, 2 * (y * size + x));
    }
  }
  const fields = [
    [8, 0x16, 'UI', ctStorage], [8, 0x18, 'UI', metadata.SOPInstanceUID],
    [8, 0x20, 'DA', metadata.StudyDate], [8, 0x30, 'TM', '120000'],
    [8, 0x60, 'CS', 'CT'], [8, 0x1030, 'LO', metadata.StudyDescription],
    [8, 0x103e, 'LO', metadata.SeriesDescription],
    [0x10, 0x10, 'PN', metadata.PatientName], [0x10, 0x20, 'LO', metadata.PatientID],
    [0x18, 0x50, 'DS', '1'],
    [0x20, 0x0d, 'UI', metadata.StudyInstanceUID], [0x20, 0x0e, 'UI', metadata.SeriesInstanceUID],
    [0x20, 0x11, 'IS', String(seriesNumber)], [0x20, 0x13, 'IS', '1'],
    [0x20, 0x32, 'DS', '0\\0\\0'], [0x20, 0x37, 'DS', '1\\0\\0\\0\\1\\0'],
    [0x20, 0x52, 'UI', metadata.FrameOfReferenceUID],
    [0x28, 2, 'US', unsigned(1)], [0x28, 4, 'CS', 'MONOCHROME2'],
    [0x28, 0x10, 'US', unsigned(size)], [0x28, 0x11, 'US', unsigned(size)],
    [0x28, 0x30, 'DS', '1\\1'], [0x28, 0x100, 'US', unsigned(16)],
    [0x28, 0x101, 'US', unsigned(12)], [0x28, 0x102, 'US', unsigned(11)],
    [0x28, 0x103, 'US', unsigned(0)], [0x28, 0x1050, 'DS', '500'],
    [0x28, 0x1051, 'DS', '1000'], [0x28, 0x1052, 'DS', '0'], [0x28, 0x1053, 'DS', '1'],
    [0x7fe0, 0x10, 'OW', pixels],
  ];
  writeFileSync(file, Buffer.concat([
    Buffer.alloc(128), Buffer.from('DICM'), element(2, 0, 'UL', unsigned(header.length, 4)), header,
    ...fields.map(field => element(...field)),
  ]));
}

for (const study of studies) {
  const StudyInstanceUID = `${root}.${study.id}`;
  const common = {
    StudyInstanceUID, PatientID: `SYNTHETIC-${study.id}`, PatientName: 'Synthetic^Fixture',
    StudyDate: '20260101', StudyTime: '120000', StudyDescription: `Synthetic CT (${study.file})`,
    ModalitiesInStudy: ['CT'], Modalities: 'CT',
  };
  const series = study.series.map((SeriesDescription, index) => {
    const SeriesNumber = index + 1;
    const SeriesInstanceUID = `${StudyInstanceUID}.${SeriesNumber}`;
    const fields = { SeriesInstanceUID, SeriesDescription, SeriesNumber, Modality: 'CT' };
    const metadata = {
      ...common, ...fields, SOPInstanceUID: SeriesInstanceUID + '.1', SOPClassUID: ctStorage,
      InstanceNumber: 1, FrameOfReferenceUID: StudyInstanceUID + '.100', SliceThickness: 1,
      Rows: size, Columns: size, SamplesPerPixel: 1, PhotometricInterpretation: 'MONOCHROME2',
      BitsAllocated: 16, BitsStored: 12, HighBit: 11, PixelRepresentation: 0,
      PixelSpacing: [1, 1], ImageOrientationPatient: [1, 0, 0, 0, 1, 0],
      ImagePositionPatient: [0, 0, 0], WindowCenter: 500, WindowWidth: 1000,
      RescaleIntercept: 0, RescaleSlope: 1,
    };
    const file = `${study.file}-${SeriesNumber}.dcm`;
    writeImage(join(output, file), metadata, SeriesNumber);
    return { ...fields, instances: [{ metadata, url: 'wadouri:/hpe-fixtures/' + file }] };
  });
  writeFileSync(join(output, study.file + '.json'), JSON.stringify({
    studies: [{ ...common, NumInstances: series.length, series }],
  }, null, 2) + '\n');
}
