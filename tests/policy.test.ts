import { it, expect } from "vitest";
import { config, compile } from "../src/config.js";
import { guard, risk } from "../src/agents/policy-gate.js";
import { issueReason, issuePriority } from "../src/agents/scout.js";
import { redact } from "../src/state/journal.js";
const p = config().policy;
it("routes manual-review rules and sensitive findings to approval", () => {
  expect(
    issuePriority({ severity: "MINOR", rule: "typescript:S7781" }),
  ).toBeLessThan(issuePriority({ severity: "MINOR", rule: "typescript:S6594" }));
  expect(
    issuePriority({ severity: "MINOR", rule: "typescript:S6594" }),
  ).toBeLessThan(issuePriority({ severity: "MAJOR", rule: "typescript:S8786" }));
  expect(
    issueReason({
      type: "CODE_SMELL",
      severity: "MINOR",
      rule: "typescript:S6594",
    }),
  ).toBe("");
  expect(
    issueReason({
      type: "CODE_SMELL",
      severity: "INFO",
      rule: "typescript:S1135",
    }),
  ).toContain("typescript:S1135");
  expect(
    issueReason({
      type: "CODE_SMELL",
      severity: "MINOR",
      rule: "typescript:S1874",
    }),
  ).toContain("typescript:S1874");
  expect(
    issueReason({
      type: "VULNERABILITY",
      severity: "MAJOR",
      rule: "text:S6389",
    }),
  ).toBe("sensitive or high severity finding");
  expect(
    issueReason({
      type: "CODE_SMELL",
      severity: "CRITICAL",
      rule: "typescript:S3776",
    }),
  ).toBe("sensitive or high severity finding");
});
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
