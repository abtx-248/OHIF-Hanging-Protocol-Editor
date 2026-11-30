OHIF Hanging Protocol Editor

Status — Proposed · 30 November 2026

Goal

Let an imaging integration engineer open a study in OHIF, build a hanging protocol graphically, and verify which display sets OHIF places in each viewport before handing the protocol to a viewer administrator. The project repository describes graphical creation of OHIF hanging protocols as its goal.

The deliverable is an independently maintained extension for OHIF Viewer, written in TypeScript and React. Its source code lives in this repository, and the extension runs inside OHIF Viewer. Include a runnable OHIF example mode that shows how to enable the editor panel and provides a setup for integration testing. A deployment can expose the panel in an existing mode by registering the extension and adding the panel to that mode’s layout. The first release targets one pinned OHIF release. Select the exact tag in the integration spike based on the intended deployment. This proposal uses OHIF 3.11 documentation as an API baseline and calls out newer packaging separately.

First release

|Capability       |Proposed behavior                                                                                                                                                                                                                  |
|-----------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
|Create or edit   |Start from a blank preset, open a saved draft, or import a supported OHIF protocol as JSON. Give each draft a display name and stable ID.                                                                                          |
|Arrange viewports|Start with a rectangular grid up to 3 × 3. Merge two adjacent rectangular areas into one viewport when their union is a rectangle. Assign a named display-set selector to each viewport. Support one stage with 2D stack viewports.|
|Define rules     |Add study eligibility rules and weighted display-set matching rules. Start with a small, typed list of attributes and operators verified against the pinned OHIF version. Candidates include modality and series description.      |
|Preview          |Apply the draft to the open study on explicit request. Report the actual match per viewport when available, including unmatched viewports. Provide a Restore viewer action.                                                        |
|Save and export  |Save locally in the browser and export portable OHIF protocol JSON. Verify developer installation in a host extension’s hanging protocol module.                                                                                   |

Support multiple stages, prior-study matching, MPR, synchronization, and shared storage in later releases as needed. DICOM Hanging Protocol Storage objects are outside this proposal. The import and export format is OHIF’s protocol definition.

User workflow

1. Open a test study and launch the Hanging Protocol Editor panel.
2. Create a draft and select a grid. Select two areas and choose Merge when they share a full edge. An area can be a single cell or an existing merged viewport. For example, merge the two cells in the top row of a 2 × 2 grid to create one wide viewport above two smaller viewports. If both areas have different selectors, choose which one to keep before applying the merge. Undo restores the previous layout and assignments. Define selectors with labels such as CT axial and CT coronal, then assign them to viewports. An assignment refers to a reusable selector, so the same protocol can match a different study later.
3. Set study eligibility and display-set rules. For a supported attribute, choose an operator and value, then specify whether a condition is required or contributes to scoring. Validate before preview and show field-level errors in the relevant editor control.
4. Choose Preview on this study. Read the applied display-set assignments and any unmatched viewports. Label the preview as a manual application. Confirm automatic selection separately by opening a fresh study in the configured mode.
5. Restore the viewer, save the draft, and export the protocol. A deployment administrator reviews the exported definition, registers it with a hanging protocol module, and configures the target mode’s eligible protocols.

Architecture

|Component            |Responsibility                                                                                                                                                                                                       |
|---------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
|Extension entry point|Expose the panel through `getPanelModule`. Keep mode activation and teardown tied to OHIF lifecycle hooks. Add a toolbar launcher only if the host workflow requires one.                                            |
|Editor panel         |Edit grid, selectors, and rules. Use the host’s UI components where compatible. Keep undo/redo scoped to draft edits and use keyboard-accessible viewport selection, merging, and assignment.                        |
|Protocol model       |Store typed, serializable draft data. Validate imports and compile the supported subset to the pinned host’s `HangingProtocol.Protocol` shape. Keep this layer independent of React and OHIF runtime services.       |
|OHIF adapter         |Read display sets through `DisplaySetService`. Register and apply preview protocols through supported host APIs. Observe hanging protocol events and viewer state to report outcomes and restore the previous layout.|
|Draft repository     |Use browser-local, versioned storage keyed by draft ID. Surface quota and storage failures and keep the current draft available for export.                                                                          |

flowchart TD
    Panel["Editor panel"] --> Model["Draft and validation"]
    Model --> Storage["Browser draft storage"]
    Model --> Compiler["OHIF protocol compiler"]
    Compiler --> Export["Protocol JSON export"]
    Compiler --> Adapter["OHIF preview adapter"]
    Adapter --> Host["OHIF services and viewer"]
    Host --> Results["Preview results"]
    Results --> Panel

Data and validation

Use a draft envelope with schemaVersion, targetOhifVersion, stable draft ID, display name, base grid dimensions, rectangular viewport bounds, viewport assignments, study rules, and selectors. Keep draft metadata separate from the exported OHIF JSON. Compile the layout to the pinned OHIF version’s supported geometry in stages[].viewportStructure and emit one entry in stages[].viewports per resulting rectangle. Compile study rules to protocolMatchingRules, and selector definitions to displaySetSelectors. Use the host’s stack viewport and tool group configuration.

• Validate that rectangles align to the base grid and cover it without overlap or gaps. Allow a merge only when two distinct areas share a full edge and their union is rectangular. Validate structural limits, supported rule attributes and operators, typed values, finite weights in the accepted range, unique selector names and IDs, and valid viewport-to-selector references. Require at least one assigned viewport. Keep unassigned viewports explicit where the pinned host supports them.
• Accept JSON as data. Reject functions, command callbacks, custom load strategies, and other features beyond the editable subset. Identify unsupported fields by path and retain the existing draft if import fails. Test import → export round trips against checked-in fixtures.
• Use stable, namespaced export IDs. Check for collisions when installing, and give preview IDs their own namespace. Exclude study, series, instance, and display-set identifiers from drafts and exports. Rule text can still contain identifiers if entered manually, so keep free-text values out of telemetry and make them visible during export review.
• Use the OHIF matcher as the source of truth. The editor can identify a dangling selector reference, but the actual winner, scores where observable, and unmatched viewports come from the host. If the host cannot distinguish a tie or explain a match, report the observed assignment without inventing a reason.

Preview and restoration

Before applying, capture the current study and mode identity, protocol and stage, and the viewport grid state required to restore manual display-set assignments. The adapter should use OHIF’s normal protocol application command where the pinned version exposes it, so protocol changes follow the viewer’s usual layout and state handling. Verify how the command handles unchanged IDs, errors, and display-set overrides.

For preview registration, investigate whether a namespaced entry added through the hanging protocol service can remain outside automatic selection for the entire session. Reuse a bounded preview registration per viewer context only if host behavior supports safe replacement. Use supported cleanup if available. If the target release cannot isolate preview entries or reliably restore the normal viewer, run preview in the reference mode with isolated viewer state. Avoid private service mutation.

Serialize Preview and Restore actions, prevent stale results from applying to a different study, and invalidate the session on study or mode exit. Restore on explicit cancellation and after a failed application if the original context is still active. Detach listeners on exit. Confirm the restored protocol, stage, grid, and manual assignments in an integration test. Determine which additional state, such as zoom or scroll position, can be restored before making that a product promise.

Packaging and verification

• Keep this repository as the extension package source. Pin a matching OHIF checkout for development and integration tests. Declare compatible peer dependencies and use the chosen host’s plugin registration workflow. OHIF 3.11 documents its CLI and pluginConfig.json workflow. Newer OHIF documentation describes create-ohif and plugin registration helpers. Use the workflow shipped with the selected tag.
• Include a sample protocol generated by the editor and a synthetic study fixture with clear matches, a missing match, and multiple candidates. Cover display sets rather than assuming every DICOM series maps to one viewport.
• Unit-test compilation, validation, supported imports, unsupported-field errors, stable export IDs, and draft migration. Test horizontal and vertical merges, invalid selections, selector conflicts, undo, and merged geometry round trips. In an actual OHIF build, verify panel registration, preview, repeated preview, restoration after failure, study switches, and automatic mode selection after installing the exported protocol.
• Release when the reference mode can build against the pinned tag and a user can create a 2 × 2 layout, merge the top row into one wide viewport, preview distinct display sets in the three resulting viewports, restore the prior manual layout, save and reload the draft, and install the exported protocol in a fresh viewer session with the same viewport geometry. Verify a study with a missing required match as part of that acceptance run.

Milestones

1. Integration spike. Pin the host tag and verify panel registration, merged viewport geometry in preview and export, protocol application, matching observability, preview isolation, and restoration. Decide whether the first release can preview in an existing mode or needs the isolated reference mode.
2. Author and export. Implement the grid and merge action, selectors, rule editor, validation, browser drafts, and portable JSON. Publish one installation example.
3. Preview and release. Connect matching feedback and restoration. Run the acceptance scenarios and document supported fields, host compatibility, and installation.

References

• Project repository
• OHIF 3.11 extensions and registration
• OHIF panel module
• OHIF 3.11 hanging protocol module
• OHIF 3.11 hanging protocol service
• OHIF 3.11 display-set service
• OHIF 3.11 modes
• OHIF plugin migration guide