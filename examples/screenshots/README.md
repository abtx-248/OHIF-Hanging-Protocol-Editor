# Walkthrough: Synthetic breast imaging

This example previews two layouts for the same synthetic study. First, give the mammogram the full left column and stack the two ultrasound views on the right. Then reopen the saved sample layout and preview the mammogram across the top.

## 1. Open the synthetic breast study

Start OHIF in the reference mode using the [setup instructions](../../README.md#run-the-reference-mode). Open the [synthetic breast study](http://localhost:3000/hanging-protocol-editor/dicomjson?url=%2Fhpe-fixtures%2Fbreast.json&hangingProtocolId=default). The main viewer starts with **Mammogram CC** in a single viewport. The **Studies** panel lists the mammogram, **Breast B-mode**, and **Breast color Doppler**.

In the **Hanging Protocol Editor**, click **Import JSON**, paste the contents of [breast-protocol.json](../fixtures/breast-protocol.json), and click **Load protocol**. Click **Save draft** to keep the original sample layout in this browser for step 9.

![Default single-viewport mammogram with all three series in the Studies panel](Screenshot%202026-12-01%20184847.png)

## 2. Reset the draft to a 2 × 2 grid

Scroll to **Viewport layout**. The imported sample already has a merge. Change **Rows** to **1** and then back to **2**, with **Columns** set to **2**. Changing the grid size clears the merges and viewport assignments. The imported selectors are still available.

![Two rows and two columns with all four viewports unassigned](Screenshot%202026-12-01%20185002.png)

## 3. Select the two left viewports

Click **Viewport 1** in the upper left and **Viewport 3** in the lower left. Both tiles highlight because they are selected. They share a full edge, so **Merge selected viewports** is enabled.

![Viewport 1 and Viewport 3 selected in the left column](Screenshot%202026-12-01%20185031.png)

## 4. Merge the left column

Click **Merge selected viewports**. The new **Viewport 1** spans both rows on the left. The two cells on the right are renumbered as **Viewport 2** above **Viewport 3**.

![Tall viewport on the left and two smaller viewports on the right](Screenshot%202026-12-01%20185049.png)

## 5. Assign the mammogram

Open **Viewport 1 selector** and choose `mammogram`. This tells OHIF which series to place in the tall viewport.

![Viewport 1 selector menu with mammogram highlighted](Screenshot%202026-12-01%20185107.png)

## 6. Assign the ultrasound views

Set **Viewport 2 selector** to `b-mode` and **Viewport 3 selector** to `color-doppler`. Both series have modality `US`. The imported selectors distinguish them by series description.

![The three viewports assigned to mammogram, b-mode, and color-doppler](Screenshot%202026-12-01%20185128.png)

## 7. Apply the draft to the open study

Scroll down to **Manual preview** and click **Preview on this study**.

![Manual preview panel with the Preview on this study button](Screenshot%202026-12-01%20185149.png)

## 8. Verify the left-column layout

Check that the mammogram fills the left column, grayscale B-mode appears at upper right, and color Doppler appears at lower right. The **Manual preview** section lists the matched series.

To export this layout for another viewer, open **Export DICOM**, select **Layout and required selectors**, and click **Download DICOM**. The receiving viewer needs support for DICOM Hanging Protocol Storage. Click **Restore viewer** when you are ready to return to the original viewer layout.

![Preview with mammography on the left, B-mode at upper right, and color Doppler at lower right](Screenshot%202026-12-01%20185207.png)

## 9. Reopen the saved sample draft

Scroll to the top of the editor. Under **Saved drafts**, select **Synthetic breast imaging layout** and click **Open draft**. This reloads the sample saved in step 1, with the top row merged.

![Saved drafts dropdown with Synthetic breast imaging layout highlighted](Screenshot%202026-12-01%20185252.png)

## 10. Preview the saved layout

Return to **Manual preview** and click **Preview on this study** again. The viewer applies the reopened draft to the same study.

![Preview on this study button ready to apply the saved draft](Screenshot%202026-12-01%20185327.png)

## 11. Verify the top-row layout

The mammogram now spans the top row. B-mode is at lower left, and color Doppler is at lower right. If you download a DICOM protocol now, it will describe this layout. Click **Restore viewer** to return to the original single-viewport view.

![Preview with mammography across the top, B-mode at lower left, and color Doppler at lower right](Screenshot%202026-12-01%20185346.png)
