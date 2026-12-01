import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const output = process.argv[2];
if (!output) throw new Error('Pass the fixture public directory.');
mkdirSync(output, { recursive: true });
const studies = JSON.parse(readFileSync(new URL('../examples/fixtures/studies.json', import.meta.url)));
const root = '1.2.826.0.1.3680043.10.5432';
const storage = {
  CT: '1.2.840.10008.5.1.4.1.1.2',
  MG: '1.2.840.10008.5.1.4.1.1.1.2',
  US: '1.2.840.10008.5.1.4.1.1.6.1',
};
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

function writeImage(file, metadata) {
  const { Modality, SamplesPerPixel, BitsAllocated, SeriesNumber } = metadata;
  const bytesPerSample = BitsAllocated / 8;
  const pixels = Buffer.alloc(size * size * SamplesPerPixel * bytesPerSample);
  const header = Buffer.concat([
    element(2, 1, 'OB', Buffer.from([0, 1])),
    element(2, 2, 'UI', metadata.SOPClassUID),
    element(2, 3, 'UI', metadata.SOPInstanceUID),
    element(2, 16, 'UI', transferSyntax),
    element(2, 18, 'UI', root),
  ]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * SamplesPerPixel * bytesPerSample;
      if (Modality === 'CT') {
        const signal = Math.hypot(x - 31, y - 31) < 22 ? 350 + 10 * x + 16 * SeriesNumber : 0;
        pixels.writeUInt16LE(signal, offset);
      } else if (Modality === 'MG') {
        const tissue = Math.hypot((x - 4) / 1.4, y - 31);
        const inclusion = Math.hypot(x - 25, y - 37) < 5 ? 600 : 0;
        pixels.writeUInt16LE(tissue < 29 ? Math.round(2550 - 62 * tissue + inclusion) : 0, offset);
      } else {
        const radius = Math.hypot(x - 31, y - 2);
        const inFan = Math.abs(x - 31) <= y * 0.65 && radius < 60 && y > 5;
        const echo = inFan ? 32 + ((x * 73 + y * 109 + x * y * 17) % 115) : 0;
        if (SamplesPerPixel === 1) {
          pixels[offset] = echo;
        } else {
          const inFlow = Math.hypot(x - 31, (y - 35) * 1.8) < 10;
          pixels.set(inFlow ? (x < 31 ? [230, 45, 30] : [35, 105, 235]) : [echo, echo, echo], offset);
        }
      }
    }
  }
  const fields = [
    [8, 8, 'CS', metadata.ImageType.join('\\')],
    [8, 0x16, 'UI', metadata.SOPClassUID], [8, 0x18, 'UI', metadata.SOPInstanceUID],
    [8, 0x20, 'DA', metadata.StudyDate], [8, 0x30, 'TM', '120000'],
    [8, 0x60, 'CS', Modality], [8, 0x1030, 'LO', metadata.StudyDescription],
    [8, 0x103e, 'LO', metadata.SeriesDescription],
    [0x10, 0x10, 'PN', metadata.PatientName], [0x10, 0x20, 'LO', metadata.PatientID],
    [0x20, 0x0d, 'UI', metadata.StudyInstanceUID], [0x20, 0x0e, 'UI', metadata.SeriesInstanceUID],
    [0x20, 0x11, 'IS', String(SeriesNumber)], [0x20, 0x13, 'IS', '1'],
    [0x28, 2, 'US', unsigned(SamplesPerPixel)], [0x28, 4, 'CS', metadata.PhotometricInterpretation],
    [0x28, 0x10, 'US', unsigned(size)], [0x28, 0x11, 'US', unsigned(size)],
    [0x28, 0x100, 'US', unsigned(BitsAllocated)], [0x28, 0x101, 'US', unsigned(metadata.BitsStored)],
    [0x28, 0x102, 'US', unsigned(metadata.HighBit)], [0x28, 0x103, 'US', unsigned(0)],
    [0x7fe0, 0x10, BitsAllocated === 8 ? 'OB' : 'OW', pixels],
  ];
  if (SamplesPerPixel > 1) fields.push([0x28, 6, 'US', unsigned(metadata.PlanarConfiguration)]);
  if (Modality !== 'US') {
    fields.push(
      [0x28, 0x30, 'DS', metadata.PixelSpacing.join('\\')],
      [0x28, 0x1050, 'DS', String(metadata.WindowCenter)],
      [0x28, 0x1051, 'DS', String(metadata.WindowWidth)],
      [0x28, 0x1052, 'DS', '0'], [0x28, 0x1053, 'DS', '1'],
    );
  }
  if (Modality === 'CT') {
    fields.push(
      [0x18, 0x50, 'DS', '1'],
      [0x20, 0x32, 'DS', metadata.ImagePositionPatient.join('\\')],
      [0x20, 0x37, 'DS', metadata.ImageOrientationPatient.join('\\')],
      [0x20, 0x52, 'UI', metadata.FrameOfReferenceUID],
    );
  }
  if (Modality === 'MG') {
    fields.push(
      [0x20, 0x62, 'CS', metadata.ImageLaterality],
      [0x18, 0x1164, 'DS', metadata.ImagerPixelSpacing.join('\\')],
      [0x18, 0x5101, 'CS', metadata.ViewPosition],
      [0x08, 0x0068, 'CS', 'FOR PRESENTATION'],
      [0x2050, 0x0020, 'CS', 'IDENTITY'],
    );
  }
  fields.sort(([groupA, tagA], [groupB, tagB]) => groupA - groupB || tagA - tagB);
  writeFileSync(file, Buffer.concat([
    Buffer.alloc(128), Buffer.from('DICM'), element(2, 0, 'UL', unsigned(header.length, 4)), header,
    ...fields.map(field => element(...field)),
  ]));
}

for (const study of studies) {
  const StudyInstanceUID = `${root}.${study.id}`;
  const definitions = study.series.map(series => typeof series === 'string'
    ? { description: series, modality: 'CT' }
    : series);
  const modalities = [...new Set(definitions.map(series => series.modality))];
  const common = {
    StudyInstanceUID, PatientID: `SYNTHETIC-${study.id}`, PatientName: 'Synthetic^Fixture',
    StudyDate: '20260101', StudyTime: '120000', StudyDescription: study.description ?? `Synthetic CT (${study.file})`,
    ModalitiesInStudy: modalities, Modalities: modalities.join('\\'),
  };
  const series = definitions.map(({ description: SeriesDescription, modality: Modality, color }, index) => {
    const SeriesNumber = index + 1;
    const SeriesInstanceUID = `${StudyInstanceUID}.${SeriesNumber}`;
    const fields = { SeriesInstanceUID, SeriesDescription, SeriesNumber, Modality };
    const metadata = {
      ...common, ...fields, SOPInstanceUID: SeriesInstanceUID + '.1', SOPClassUID: storage[Modality],
      ImageType: Modality === 'US'
        ? ['ORIGINAL', 'PRIMARY', '', color ? '0011' : '0001']
        : ['ORIGINAL', 'PRIMARY'],
      InstanceNumber: 1, Rows: size, Columns: size,
      SamplesPerPixel: color ? 3 : 1, PhotometricInterpretation: color ? 'RGB' : 'MONOCHROME2',
      ...(color && { PlanarConfiguration: 0 }),
      BitsAllocated: Modality === 'US' ? 8 : 16,
      BitsStored: Modality === 'US' ? 8 : 12,
      HighBit: Modality === 'US' ? 7 : 11, PixelRepresentation: 0,
      ...(Modality === 'CT' && {
        FrameOfReferenceUID: StudyInstanceUID + '.100', SliceThickness: 1,
        ImageOrientationPatient: [1, 0, 0, 0, 1, 0], ImagePositionPatient: [0, 0, 0],
      }),
      ...(Modality === 'MG' && {
        ImageLaterality: 'L', ViewPosition: 'CC', ImagerPixelSpacing: [0.1, 0.1],
      }),
      ...(Modality !== 'US' && {
        PixelSpacing: Modality === 'MG' ? [0.1, 0.1] : [1, 1],
        WindowCenter: Modality === 'MG' ? 1500 : 500,
        WindowWidth: Modality === 'MG' ? 3000 : 1000,
        RescaleIntercept: 0, RescaleSlope: 1,
      }),
    };
    const file = `${study.file}-${SeriesNumber}.dcm`;
    writeImage(join(output, file), metadata);
    return { ...fields, instances: [{ metadata, url: 'wadouri:/hpe-fixtures/' + file }] };
  });
  writeFileSync(join(output, study.file + '.json'), JSON.stringify({
    studies: [{ ...common, NumInstances: series.length, series }],
  }, null, 2) + '\n');
}
