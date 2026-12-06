import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { extractArtifact } from "./extraction/ArtifactExtraction.js";
import { ArtifactResourceScope } from "../resources/ArtifactResourceScope.js";
import { chromiumPak } from "../domain/chromiumPak.fixture.js";
import {
  createTestTempDirectory,
  createTestTempFile,
} from "../../tests/fixtures/temporaryDirectory.js";
import { scanCanonicalArtifactInventory } from "../../tests/fixtures/artifactInventory.js";
import { ChromiumPakArtifactReader } from "./ChromiumPakArtifactReader.js";
import { collectEntries } from "../../tests/fixtures/artifactEntries.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const pack = () =>
  chromiumPak({
    resources: [
      { id: 10, bytes: bytes("first-resource") },
      { id: 30, bytes: Buffer.from([0x1f, 0x8b, 0x08, 0x00]) },
    ],
    aliases: [{ id: 20, resourceId: 10 }],
  });

it("inventories a pack and extracts each stored range unchanged", async () => {
  const data = pack();
  const path = await createTestTempFile("rea-pak-", "resources.pak", data);
  const snapshot = await scanCanonicalArtifactInventory(path);
  expect(snapshot.manifest.root_format).toBe("chromium-pak");
  expect(snapshot.coverage).toMatchObject({ status: "complete" });
  expect(
    snapshot.occurrences.find((row) => row.logical_path === ".")
      ?.format_metadata,
  ).toMatchObject({
    kind: "chromium-pak",
    version: 5,
    encoding: "binary",
    resource_count: 2,
    alias_count: 1,
  });
  expect(
    snapshot.occurrences.find(
      (row) => row.logical_path === "resources/30.stored",
    ),
  ).toMatchObject({
    format_metadata: {
      kind: "chromium-pak-entry",
      role: "resource",
      resource_id: 30,
      codec: "gzip",
    },
  });
  expect(
    snapshot.occurrences.find(
      (row) => row.logical_path === "aliases/20.stored",
    ),
  ).toMatchObject({
    format_metadata: { role: "alias", alias_of: 10, resource_id: 20 },
  });

  const directory = await createTestTempDirectory("rea-pak-extract-");
  const resourceScope = new ArtifactResourceScope();
  try {
    const extracted = await extractArtifact({
      inputPath: path,
      inputFormat: "chromium-pak",
      outputRoot: join(directory, "out"),
      environment: process.env,
      integrityPolicy: "fail",
      resourceScope,
    });
    const stored = (name: string) =>
      readFile(join(extracted.output_root, name));
    expect(
      (await stored("resources/10.stored")).equals(
        Buffer.from("first-resource"),
      ),
    ).toBe(true);
    expect(
      (await stored("aliases/20.stored")).equals(Buffer.from("first-resource")),
    ).toBe(true);
    expect(
      (await stored("resources/30.stored")).equals(
        Buffer.from([0x1f, 0x8b, 0x08, 0x00]),
      ),
    ).toBe(true);
  } finally {
    await resourceScope.close();
  }
});

it("names a version 4 pack's header", async () => {
  const path = await createTestTempFile(
    "rea-pak4-",
    "locales.pak",
    chromiumPak({ version: 4, resources: [{ id: 1, bytes: bytes("x") }] }),
  );
  const snapshot = await scanCanonicalArtifactInventory(path);
  expect(snapshot.manifest.root_format).toBe("chromium-pak");
  expect(
    snapshot.occurrences.find((row) => row.logical_path === ".")
      ?.format_metadata,
  ).toMatchObject({ version: 4, layout: "v4", alias_count: 0 });
});

it("inventories an empty pack with only its header", async () => {
  const empty = Buffer.from("050000000100000000000000000012000000", "hex");
  const path = await createTestTempFile("rea-pak-empty-", "locale.pak", empty);
  const snapshot = await scanCanonicalArtifactInventory(path);
  expect(snapshot.manifest.root_format).toBe("chromium-pak");
  expect(snapshot.coverage).toMatchObject({ status: "unknown" });
  expect(
    snapshot.occurrences.find((row) => row.logical_path === ".")
      ?.format_metadata,
  ).toMatchObject({ kind: "chromium-pak", version: 5, resource_count: 0 });
});

it("refuses a pack whose offsets decrease", async () => {
  const data = pack();
  const secondOffset = data.readUInt32LE(12 + 6 + 2);
  data.writeUInt32LE(secondOffset + 1, 14);
  const path = await createTestTempFile("rea-pak-bad-", "broken.pak", data);
  // The reader is invoked directly so the failure surfaces as a parse error.
  const reader = new ChromiumPakArtifactReader(path);
  try {
    await expect(collectEntries(reader)).rejects.toMatchObject({
      reason: "malformed",
    });
  } finally {
    await reader.close();
  }
});

it("inventories a real Electron pack unchanged", async () => {
  const path = join(
    await createTestTempDirectory("rea-pak-golden-"),
    "vscode_chrome_100_percent.pak",
  );
  const real = await readFile(
    new URL(
      "../../tests/fixtures/chromiumPak/vscode_chrome_100_percent.pak",
      import.meta.url,
    ),
  );
  await writeFile(path, real);
  const snapshot = await scanCanonicalArtifactInventory(path);
  expect(snapshot.manifest.root_format).toBe("chromium-pak");
  const root = snapshot.occurrences.find((row) => row.logical_path === ".");
  expect(root?.format_metadata).toMatchObject({
    kind: "chromium-pak",
    version: 5,
    resource_count: 164,
    alias_count: 52,
  });
  expect(
    snapshot.occurrences.filter((row) =>
      row.logical_path.startsWith("aliases/"),
    ),
  ).toHaveLength(52);
});
