import { z } from "zod";
import { peImportsSchema } from "../native/peImports.js";
import { ok } from "../result.js";
import type { AnalysisViewParent } from "./analysisViewParent.js";
import { createAnalysisViewResultReader } from "./analysisViewParent.js";
import {
  ownedView,
  type AdmittedView,
  type SummaryAnalysisView,
} from "./analysisViewShape.js";
import { invalidAnalysisView } from "./analysisViewErrors.js";
import { artifactSummaryViewFields } from "./analysisViewBase.js";
import { boundedViewLimitations } from "./analysisViewCoverage.js";
import { viewParentIdentity } from "./viewParentIdentity.js";

/** Import identity, coverage and counts; the DLL/function rows stay in the complete parent. */
export const peImportsSummarySchema = peImportsSchema
  .omit({
    imports: true,
    delay_imports: true,
    issues: true,
    limitations: true,
  })
  .extend({
    import_dll_count: z.int().nonnegative(),
    import_function_count: z.int().nonnegative(),
    delay_import_dll_count: z.int().nonnegative(),
    delay_import_function_count: z.int().nonnegative(),
    issue_count: z.int().nonnegative(),
    limitation_count: z.int().nonnegative(),
  });

const readReport = createAnalysisViewResultReader(peImportsSchema);

const functionCount = (
  tables: readonly { readonly functions: readonly unknown[] }[],
): number => tables.reduce((total, table) => total + table.functions.length, 0);

/** Summarize retained PE import facts without reopening the artifact. */
export const projectPeImportsView = (
  parent: AnalysisViewParent,
  admitted: AdmittedView,
) => {
  const view = ownedView<SummaryAnalysisView>(admitted, "summary");
  if (view === undefined)
    return invalidAnalysisView("This Evidence supports only the summary view.");
  const parsed = readReport(parent);
  if (!parsed.ok) return parsed;
  const report = parsed.value;
  const summary = {
    artifact: report.artifact,
    format: report.format,
    machine: report.machine,
    bits: report.bits,
    architecture: report.architecture,
    image_base: report.image_base,
    import_directory: report.import_directory,
    delay_import_directory: report.delay_import_directory,
    imphash: report.imphash,
    coverage: report.coverage,
    header_anomalies: report.header_anomalies,
    import_dll_count: report.imports.length,
    import_function_count: functionCount(report.imports),
    delay_import_dll_count: report.delay_imports.length,
    delay_import_function_count: functionCount(report.delay_imports),
    issue_count: report.issues.length,
    limitation_count: report.limitations.length,
  };
  const { artifact, ...fields } = artifactSummaryViewFields(
    view,
    summary,
    report.imports.length + report.delay_imports.length,
  );
  return ok({
    ...viewParentIdentity(parent, "inspect_pe_imports"),
    artifact,
    limitations: boundedViewLimitations(parent, report.limitations),
    unknowns:
      report.coverage.status === "complete"
        ? []
        : [
            report.coverage.reason ??
              "Import coverage is incomplete; a summary cannot establish absent imports.",
          ],
    ...fields,
  });
};
