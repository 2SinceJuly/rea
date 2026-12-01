import { z } from "zod";
import { peResourcesSchema } from "../native/peResources.js";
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

/** Resource identity, coverage and counts; directories, rows and icon edges stay in the complete parent. */
export const peResourcesSummarySchema = peResourcesSchema
  .omit({
    directories: true,
    resources: true,
    icon_groups: true,
    limitations: true,
  })
  .extend({
    directory_count: z.int().nonnegative(),
    resource_count: z.int().nonnegative(),
    icon_group_count: z.int().nonnegative(),
    icon_image_count: z.int().nonnegative(),
    limitation_count: z.int().nonnegative(),
  });

const readReport = createAnalysisViewResultReader(peResourcesSchema);

/** Summarize retained PE resource facts without reopening the artifact. */
export const projectPeResourcesView = (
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
    image_base: report.image_base,
    directory: report.directory,
    coverage: report.coverage,
    header_anomalies: report.header_anomalies,
    directory_count: report.directories.length,
    resource_count: report.resources.length,
    icon_group_count: report.icon_groups.length,
    icon_image_count: report.icon_groups.reduce(
      (total, group) => total + group.images.length,
      0,
    ),
    limitation_count: report.limitations.length,
  };
  const { artifact, ...fields } = artifactSummaryViewFields(
    view,
    summary,
    report.resources.length,
  );
  return ok({
    ...viewParentIdentity(parent, "inspect_pe_resources"),
    artifact,
    limitations: boundedViewLimitations(parent, report.limitations),
    unknowns: [],
    ...fields,
  });
};
