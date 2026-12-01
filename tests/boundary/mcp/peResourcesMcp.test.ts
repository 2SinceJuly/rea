import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "vitest";

import { BINARY_DIAGNOSTICS_TOOL_CONTRACTS } from "../../../src/contracts/native/binaryDiagnosticsToolContracts.js";
import { peResourcesSchema } from "../../../src/domain/native/peResources.js";
import { peResourceFixture } from "../../../src/domain/pe/peResources.fixture.js";
import { createServer } from "../../../src/server/createServer.js";
import { createTestBinarySession } from "../../fixtures/binarySession.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { mcpTest } from "../../support/mcp/mcpFixture.js";

const contract = BINARY_DIAGNOSTICS_TOOL_CONTRACTS.find(
  (item) => item.name === "inspect_pe_resources",
);
if (contract === undefined)
  throw new Error("Missing inspect_pe_resources contract");
/** Complete Evidence only: these assertions read directories and resources. */
const completeEvidenceSchema = contract.outputSchema.safeExtend({
  normalized_result: peResourcesSchema,
});

const resourceSession = () =>
  createTestBinarySession(() => {
    throw new Error("PE resource inspection must not start a deep provider");
  });

mcpTest(
  "reads complete resource identities when detail is complete",
  async ({ mcp }) => {
    const session = resourceSession();
    try {
      const client = await mcp.connect(
        createServer({ kind: "session", session }),
      );
      const root = await createTestTempDirectory("rea-pe-resources-complete-");
      const path = join(root, "resource.exe");
      await writeFile(path, peResourceFixture(false).bytes);
      const response = await client.callTool({
        name: "inspect_pe_resources",
        arguments: { path, detail: "complete" },
      });
      expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
      const evidence = completeEvidenceSchema.parse(response.structuredContent);
      expect(evidence.normalized_result.coverage).toMatchObject({
        status: "complete",
        resources: 5,
      });
      expect(evidence.normalized_result.resources).toHaveLength(5);
      expect(evidence.normalized_result.directories.length).toBeGreaterThan(0);
    } finally {
      await session.close();
    }
  },
);

mcpTest(
  "summarizes a resource tree when detail selects the summary",
  async ({ mcp }) => {
    const session = resourceSession();
    try {
      const client = await mcp.connect(
        createServer({ kind: "session", session }),
      );
      const root = await createTestTempDirectory("rea-pe-resources-summary-");
      const path = join(root, "resource.exe");
      await writeFile(path, peResourceFixture(false).bytes);
      const response = await client.callTool({
        name: "inspect_pe_resources",
        arguments: { path, detail: "summary" },
      });
      expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
      expect(
        contract.outputSchema.parse(response.structuredContent)
          .normalized_result,
      ).toMatchObject({
        kind: "summary",
        parent_operation: "inspect_pe_resources",
        summary: {
          format: "pe32",
          resource_count: 5,
          icon_group_count: 1,
          icon_image_count: 2,
        },
      });
    } finally {
      await session.close();
    }
  },
);

mcpTest("advertises inspect_pe_resources annotations", async ({ mcp }) => {
  const session = resourceSession();
  try {
    const client = await mcp.connect(
      createServer({ kind: "session", session }),
    );
    const advertised = (await client.listTools()).tools.find(
      (tool) => tool.name === "inspect_pe_resources",
    );
    expect(advertised?.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: true,
    });
  } finally {
    await session.close();
  }
});
