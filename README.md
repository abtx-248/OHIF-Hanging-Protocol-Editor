# OHIF-Hanging-Protocol-Editor
Create, preview, save, and export hanging protocols inside OHIF Viewer.

## Compatibility

This source package runs inside OHIF Viewer **v3.11.0** (commit
`522531cc5c97ed05470f55a7a8f6571d9a512bd4`) with React 18. It supports one
stage of 2D stack viewports using the host's `default` tool group. Layouts use
a base grid of 1–3 rows and columns with rectangular merges.

| Rule scope | Attribute | Supported condition |
| --- | --- | --- |
| Study eligibility | Modalities in study | Includes one modality code |
| Display-set selector | Modality | Equals |
| Display-set selector | Series description | Equals or contains, ignoring case for contains |

Rules take string values and integer weights from 1 to 100. Automatic
selection uses the host's matcher and requires a positive study-rule score.
The reference mode configures `default` as the fallback. Selectors are reusable
across viewports. Browser drafts preserve selector labels. Imported OHIF JSON
uses selector IDs as labels because OHIF's selector definition has no display
name field.

The editor accepts the supported subset of OHIF protocol JSON and reports
unsupported fields by path. For developer review, the export pane shows the
full JSON before download. Manual preview is enabled by the reference mode,
and uses the actual OHIF display-set assignments and available scores. Studio
or clinical deployments can add the panel for authoring and export. Restore
reinstates the captured protocol, stage, grid and display-set assignments.
Camera and slice-position restoration are outside this release.

## Run the reference mode

Use a separate OHIF checkout, Node.js 24 for the editor scripts, and Yarn
Classic 1.22.22 for the Viewer workspace. The setup script copies the local
source packages into OHIF workspaces and updates the pinned release's
`platform/app/pluginConfig.json`. It also generates two synthetic CT studies and one synthetic breast study
with viewable DICOM image files.

From this repository:

```sh
git clone --depth 1 --branch v3.11.0 https://github.com/OHIF/Viewers.git ../ohif-3.11.0
node scripts/setup-ohif.mjs ../ohif-3.11.0 --install-sample
```

From the OHIF checkout:

```sh
yarn install --frozen-lockfile
APP_CONFIG=config/hpe-reference.js OHIF_OPEN=false yarn dev:fast
```

Open the [complete reference study](http://localhost:3000/hanging-protocol-editor/dicomjson?url=%2Fhpe-fixtures%2Fcomplete.json&hangingProtocolId=default)
or the [study missing a required match](http://localhost:3000/hanging-protocol-editor/dicomjson?url=%2Fhpe-fixtures%2Fmissing.json&hangingProtocolId=default).
The explicit protocol override starts the viewer in its default layout for
manual preview and restore. Remove that query parameter to exercise automatic
selection when the example is installed. Run setup without `--install-sample`
for an authoring-only reference configuration.

The [sample protocol](examples/installation-extension/protocol.json) puts
Axial preferred in the wide top viewport, Coronal on the lower left, and
Sagittal on the lower right. The missing-match study leaves the lower-right
viewport empty. Paste that JSON into the panel's import form to start from the
sample.

To test a mixed-modality layout, open the [synthetic breast study](http://localhost:3000/hanging-protocol-editor/dicomjson?url=%2Fhpe-fixtures%2Fbreast.json&hangingProtocolId=default),
import the [breast protocol JSON](examples/fixtures/breast-protocol.json), and
click **Preview on this study**. The mammogram appears across the top, with
grayscale B-mode on the lower left and red-and-blue color Doppler on the lower
right. All three series share one synthetic patient and DICOM study. The two
ultrasound selectors use the series descriptions to distinguish their `US`
display sets.

Follow the [illustrated breast study walkthrough](examples/screenshots/README.md)
to build a left-column layout and compare it with the saved sample.

## Export for another DICOM viewer

Click **Export DICOM** in the editor and choose **Download DICOM**. The file is
a DICOM Part 10 Hanging Protocol Storage instance with the current editor grid,
including merged viewports. The receiving viewer must support importing and
applying this SOP class.

- **Layout and required selectors** exports assigned viewports with exact
  `Modality` and `SeriesDescription` rules. Study modality rules supply the
  protocol's intended modalities, or the export derives them from the assigned
  selectors. DICOM viewers apply their own study-selection behavior. Optional
  rules and OHIF scores are omitted, and unassigned viewports remain gaps.
  Required substring rules must be changed to Equals for this export.
- **Layout only** preserves every viewport and uses one modality-based image
  set across the layout. Enter a DICOM modality such as `CT`, `MG`, or `US`.

The export uses a single screen and current image sets. It contains no acquired
images or references to the viewer's open patient or study. Review any
free-text selector values before sharing, just as for JSON export.

## Register in an existing deployment

Add the extension workspace package to the host's OHIF 3.11
`pluginConfig.json` extensions list. Add
`@abtx-248/ohif-hanging-protocol-editor.panelModule.editor` to the desired
mode's `leftPanels` or `rightPanels` viewer layout.

To install a reviewed export, place its JSON in a host extension and return
`{ name: protocol.id, protocol }` from its `getHangingProtocolModule`. Follow
the [example installation extension](examples/installation-extension/index.ts)
for the collision check. Register the extension and add the exported ID to
the target mode's `hangingProtocol` array alongside `default`. Rebuild the
viewer and open a fresh study with no explicit protocol override.

The reference mode keeps the preview ID outside its automatic protocol
allowlist. OHIF v3.11.0 exposes registration and replacement but has no public
removal API. The integration therefore reuses one registration per viewer
instance, with empty automatic study rules. The panel enables preview only
in the reference mode.

## Verification

```sh
npm install --legacy-peer-deps
npm run typecheck
npm test
```

For the browser acceptance suite, start the reference viewer with
`--install-sample` as shown above. Install the host's Playwright Chromium
or set `HPE_CHROMIUM` to a compatible local Chromium executable. Then run:

```sh
node scripts/test-ohif.mjs ../ohif-3.11.0
```

The suite exercises the actual Viewer services, with keyboard-assisted merge,
preview and repeated preview, display-set matches, rollback after an
injected application failure, manual assignment restoration, same-session
study changes, draft reload, export, and automatic selection of the installed
protocol. It also verifies that the three breast display sets match separate
viewports, load their pixel data, and preserve the Doppler colors. The unit
suites also cover invalid geometry, import rejection, migration and study changes.

See the [design document](docs/hanging-protocol-editor-design.md) for the
project scope.
