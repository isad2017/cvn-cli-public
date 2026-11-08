/**
 * Verify a publication was saved with the DOI in the "Identificador publicación"
 * section. Opens the most recently saved publication and reads the DOI field.
 */
import {
  launchCaptureSession,
  fillOneField,
  prompt,
} from "./src/capture-helpers.js";

const { context, page } = await launchCaptureSession({ headless: false });

try {
  prompt(
    "Press ENTER to navigate to Publicaciones (to find the saved paper)...",
  );
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true });
  await page.waitForTimeout(7000);
  await page
    .locator("text=Publicaciones científicas y técnicas")
    .first()
    .click({ force: true });
  await page.waitForTimeout(7000);

  // Click the Edit (lápiz) icon on the first row (most recent)
  prompt("Press ENTER to edit the first (most recent) publication...");
  await page
    .locator("img[title='Modificar']")
    .first()
    .click()
    .catch(async () => {
      // Fallback: try Edit icon
      await page.locator("img[title='Editar']").first().click();
    });
  await page.waitForTimeout(6000);

  // Scroll to the identifier section
  await page.evaluate(() => {
    for (const e of document.querySelectorAll(".gwt-Label")) {
      if ((e.textContent || "").includes("Identificador publicación")) {
        e.scrollIntoView();
        break;
      }
    }
  });
  await page.waitForTimeout(1500);

  // Read the identifier table — look for the DOI value and type
  const idInfo = await page.evaluate(() => {
    const inputs = Array.from(
      document.querySelectorAll("input.gwt-TextBox, input.longTextBox"),
    );
    const selects = Array.from(document.querySelectorAll("select.gwt-ListBox"));
    const result = {
      doiValue: null,
      doiType: null,
      allInputs: [],
      allSelects: [],
    };
    for (const inp of inputs) {
      if (
        inp.value &&
        (inp.value.includes("10.") || inp.value.includes("doi"))
      ) {
        result.doiValue = inp.value;
      }
      result.allInputs.push(inp.value);
    }
    for (const sel of selects) {
      if (sel.selectedIndex >= 0) {
        const val = sel.options[sel.selectedIndex];
        result.allSelects.push({
          value: sel.value,
          text: val ? val.textContent.trim() : "",
        });
        if (val && (val.textContent.includes("DOI") || sel.value === "040")) {
          result.doiType = val.textContent.trim();
        }
      }
    }
    return result;
  });

  console.log("\n=== Identifier verification ===");
  console.log("DOI type found:", idInfo.doiType || "(not found)");
  console.log("DOI value found:", idInfo.doiValue || "(not found)");
  console.log("\nAll inputs:", idInfo.allInputs.filter((v) => v).slice(0, 10));
  console.log(
    "All selects (non-empty):",
    idInfo.allSelects.filter((s) => s.value),
  );

  const ok = idInfo.doiValue && idInfo.doiType;
  console.log(
    "\n" +
      (ok
        ? "🎉 DOI saved correctly in Identificador publicación!"
        : "❌ DOI not found in the form"),
  );

  prompt("Press ENTER to close...");
} finally {
  await context.close();
}
