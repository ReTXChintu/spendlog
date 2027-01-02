import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { offeredVersion } from "./version";

/** A releases folder whose app is recorded as [version]. */
function releases(version?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spendlog-releases-"));
  if (version !== undefined) fs.writeFileSync(path.join(dir, "SpendLog.version"), version);
  return dir;
}

test("a new version isn't offered until its app can be downloaded", () => {
  assert.equal(offeredVersion(releases("0.13.2\n"), "0.14.0"), "0.13.2");
  assert.equal(offeredVersion(releases("0.14.0\n"), "0.14.0"), "0.14.0");
});

test("an app ahead of the server isn't offered until the server catches up", () => {
  assert.equal(offeredVersion(releases("0.10.0"), "0.9.0"), "0.9.0");
});

test("with nothing usable recorded, the server's own version is offered", () => {
  assert.equal(offeredVersion(releases(), "0.14.0"), "0.14.0");
  assert.equal(offeredVersion(releases("<html>"), "0.14.0"), "0.14.0");
  assert.equal(offeredVersion("", "0.14.0"), "0.14.0");
});
