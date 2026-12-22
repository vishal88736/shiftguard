import { it, expect } from "vitest";
import { config, compile } from "../src/config.js";
import { guard, risk } from "../src/agents/policy-gate.js";
import { redact } from "../src/state/journal.js";
const p = config().policy;
it.each([
  ".env.local",
  ".github/job.ts",
  "a.key",
  "keys.ts",
  "payment.ts",
  "auth/a.ts",
  "package-lock.json",
  "sonar-project.properties",
  "migrations/a.ts",
])("protects %s", (file) => expect(risk(file, p)).toBeTruthy());
it("rejects bypasses and enforces caps", () => {
  const d = { file: "src/a.ts", removed: [], added: ["ok"] };
  expect(guard([d], p)).toBe("");
  for (const s of ["test.skip", "NOSONAR", "eslint-disable"])
    expect(guard([{ ...d, added: [s] }], p)).toBeTruthy();
  expect(guard([{ ...d, removed: ["expect(x)"] }], p)).toBeTruthy();
  expect(guard(Array(4).fill(d), p)).toBeTruthy();
  expect(guard([{ ...d, added: Array(101).fill("x") }], p)).toBeTruthy();
  expect(redact("Bearer example-value")).not.toContain("example-value");
  expect(() => compile("merge everything")).toThrow();
});
