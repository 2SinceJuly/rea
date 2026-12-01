import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { BINARY_DIAGNOSTICS_TOOL_CONTRACTS } from "../../../src/contracts/native/binaryDiagnosticsToolContracts.js";
import { createServer } from "../../../src/server/createServer.js";
import { peImportsSchema } from "../../../src/domain/native/peImports.js";
import {
  peImportImage,
  peImportDirectoryAtRva,
  peImportDirectoryMappingStops,
} from "../../fixtures/binaryDiagnostics/peImports.js";
import { advertisedMcpToolSchemas } from "../../fixtures/advertisedMcpTool.js";
import { createTestBinarySession } from "../../fixtures/binarySession.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { fileInspectionTest } from "../../support/mcp/fileInspection.js";
import { mcpTest } from "../../support/mcp/mcpFixture.js";

const contract = BINARY_DIAGNOSTICS_TOOL_CONTRACTS.find(
  (item) => item.name === "inspect_pe_imports",
);
if (contract === undefined)
  throw new Error("Missing inspect_pe_imports contract");
/** These assertions read the import rows that only complete Evidence carries. */
const completeEvidenceSchema = contract.outputSchema.safeExtend({
  normalized_result: peImportsSchema,
});

fileInspectionTest(
  "advertises inspect_pe_imports and reads named imports",
  async ({ client }) => {
    const { toolDefinition: advertised } = await advertisedMcpToolSchemas(
      client,
      "inspect_pe_imports",
    );
    expect(advertised?.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: true,
    });
    const root = await createTestTempDirectory("rea-pe-imports-mcp-");
    const path = join(root, "app.exe");
    await writeFile(path, peImportImage({ bits: 64 }));
    const response = await client.callTool(
      { name: "inspect_pe_imports", arguments: { path, detail: "complete" } },
      { toolDefinition: advertised },
    );
    expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
    const evidence = completeEvidenceSchema.parse(response.structuredContent);
    expect(evidence.normalized_result.format).toBe("pe32-plus");
    expect(evidence.normalized_result.imports[0]?.name).toBe("KERNEL32.dll");
    expect(
      evidence.normalized_result.imports[0]?.functions.map((row) => row.name),
    ).toEqual(["GetProcAddress", "ExitProcess"]);
    for (const [label, bytes, rva] of [
      ["rva", peImportDirectoryAtRva("standard", 0xfffffff0), 0xfffffff0],
      ["mapping", peImportDirectoryMappingStops("standard", 0), 0x40000000],
    ] as const) {
      const partialPath = join(root, `invalid-first-descriptor-${label}.exe`);
      await writeFile(partialPath, bytes);
      const partial = await client.callTool(
        {
          name: "inspect_pe_imports",
          arguments: { path: partialPath, detail: "complete" },
        },
        { toolDefinition: advertised },
      );
      expect(partial.isError, JSON.stringify(partial.content)).not.toBe(true);
      const partialReport = completeEvidenceSchema.parse(
        partial.structuredContent,
      ).normalized_result;
      expect(partialReport.import_directory).toMatchObject({
        rva,
        locations: [],
      });
      expect(partialReport.coverage.status).toBe("partial");
      expect(partialReport.imphash.md5).toBeNull();
    }
  },
);

mcpTest(
  "summarizes an import table when detail selects the summary",
  async ({ mcp }) => {
    const session = createTestBinarySession(() => {
      throw new Error("PE import inspection must not start a deep provider");
    });
    const client = await mcp.connect(
      createServer({ kind: "session", session }),
    );
    try {
      const root = await createTestTempDirectory("rea-pe-imports-summary-");
      const path = join(root, "KERNEL32.exe");
      await writeFile(path, peImportImage({ bits: 64 }));
      const summarized = await client.callTool({
        name: "inspect_pe_imports",
        arguments: { path, detail: "summary" },
      });
      expect(summarized.isError, JSON.stringify(summarized.content)).not.toBe(
        true,
      );
      expect(
        contract.outputSchema.parse(summarized.structuredContent)
          .normalized_result,
      ).toMatchObject({
        kind: "summary",
        parent_operation: "inspect_pe_imports",
        summary: {
          format: "pe32-plus",
          import_dll_count: 1,
          import_function_count: 2,
          delay_import_dll_count: 0,
          issue_count: 0,
        },
      });
    } finally {
      await session.close();
    }
  },
);
