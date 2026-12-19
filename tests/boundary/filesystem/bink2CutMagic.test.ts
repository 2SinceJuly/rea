import { expect, it } from "vitest";
import { recognizeArtifactFormat } from "../../../src/domain/artifactFormatRecognition.js";
import { classifyArtifactBytesAtPath } from "../../fixtures/artifactClassification.js";
import { inventoryArtifact } from "../../fixtures/artifactInventory.js";
import { createTestTempFile } from "../../fixtures/temporaryDirectory.js";

const MAGIC = Buffer.from("KB2", "latin1");

it.each([1, 2])(
  "reports a Bink 2 clip that ends after %s magic bytes as truncated",
  async (availableBytes) => {
    const bytes = MAGIC.subarray(0, availableBytes);
    expect(classifyArtifactBytesAtPath("clip.bk2", bytes).format).toBe("bink2");
    const path = await createTestTempFile(
      "rea-bink2-cut-magic-",
      "clip.bk2",
      bytes,
    );
    await expect(inventoryArtifact(path)).rejects.toMatchObject({
      parseFailure: {
        kind: "truncated",
        format: "bink2",
        detail: "Bink 2 header is cut off",
        offset: 0,
        extent: { availableBytes, requiredBytes: 44 },
      },
    });
  },
);

it("keeps a magic prefix that continues or diverges unrecognized", () => {
  expect(
    classifyArtifactBytesAtPath("notes.txt", Buffer.from("KB notes")).format,
  ).toBe("file");
  expect(
    classifyArtifactBytesAtPath("clip.bk2", Buffer.from("KX", "latin1")).format,
  ).toBe("file");
  const continued = Buffer.alloc(44);
  continued.write("KB", "latin1");
  expect(classifyArtifactBytesAtPath("clip.bk2", continued).format).toBe("file");
});

it.each([1, 2])(
  "keeps a %s-byte magic prefix of a longer file unrecognized",
  (prefixBytes) => {
    expect(
      recognizeArtifactFormat({
        prefix: MAGIC.subarray(0, prefixBytes),
        fileSize: 44,
        espFlashLayout: false,
      }),
    ).toBeUndefined();
  },
);
