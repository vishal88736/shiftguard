import { it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { atomic, read, lock, fresh } from "../src/state/checkpoint.js";
it("persists the next step, excludes concurrent writers and recovers a dead PID", () => {
  const dir = mkdtempSync(tmpdir() + "/sg-");
  try {
    const file = dir + "/state";
    atomic(file, fresh());
    atomic(file, { step: "verify_local", done: ["invoke_tirion"] });
    expect(read(file, {})).toEqual({
      step: "verify_local",
      done: ["invoke_tirion"],
    });
    atomic(dir + "/lock", 2147483647);
    const release = lock(dir + "/lock");
    expect(() => lock(dir + "/lock")).toThrow();
    release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
