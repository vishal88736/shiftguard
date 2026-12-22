import { it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { config } from "../src/config.js";
import { fresh } from "../src/state/checkpoint.js";
import { crew, type Ports } from "../src/omega/crew.js";
import { parse } from "../src/tools/tirion.js";
it("recognizes refusals and connection failures", () => {
  expect(parse(1, '{"exit_classification":"permission_fail"}', "").kind).toBe(
    "denied",
  );
  expect(parse(75, "", "").kind).toBe("retry");
});
it.each(["VERIFIED", "REVERTED", "PENDING_APPROVAL"])(
  "runs real Omega with stub ports: %s",
  async (status) => {
    const s = config(),
      cwd = process.cwd(),
      dir = mkdtempSync(tmpdir() + "/sg-");
    process.chdir(dir);
    try {
      const cleanup = vi.fn(async () => {});
      const p: Ports = {
        scout: async () => [
          {
            id: "job",
            status: "PENDING",
            file: "src/a.ts",
            done: [],
            evidence: "lint",
          },
        ],
        prepare: async () => {},
        tirion: async () => ({
          kind: status === "PENDING_APPROVAL" ? "denied" : "ok",
        }),
        inspect: async () => [{ file: "src/a.ts", added: ["ok"], removed: [] }],
        local: async () => {
          if (status === "REVERTED") throw Error("regression");
        },
        verify: async (_s, _c, t) => {
          t.gate = "OK";
        },
        cleanup,
      };
      const c = fresh();
      expect((await crew(c, s, p))?.status).toBe(status);
      expect(cleanup).toHaveBeenCalledWith(
        s,
        c.tasks[0],
        status !== "VERIFIED",
      );
    } finally {
      process.chdir(cwd);
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
import {
  git,
  inspect,
  cleanup,
  tree,
  dependencyCommand,
} from "../src/tools/git.js";
import { writeFileSync, existsSync } from "node:fs";
it("rolls back a real Git worktree without changing main", async () => {
  const s = config(),
    cwd = process.cwd(),
    dir = mkdtempSync(tmpdir() + "/sg-");
  process.chdir(dir);
  try {
    s.repo = dir;
    expect(() => dependencyCommand(dir)).toThrow("lockfile");
    writeFileSync("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    expect(dependencyCommand(dir)).toEqual([
      "pnpm",
      ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline"],
    ]);
    await git(dir, "init", "-b", "main");
    writeFileSync("a.ts", "old\n");
    await git(dir, "add", "a.ts");
    await git(
      dir,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "baseline",
    );
    const base = await git(dir, "rev-parse", "HEAD");
    const t = {
      id: "test",
      branch: "shiftguard/test/test",
      file: "a.ts",
      done: [],
      status: "FIXED" as const,
      evidence: "test",
    };
    await git(dir, "worktree", "add", "-b", t.branch, tree(t), base);
    writeFileSync(tree(t) + "/a.ts", "new\n");
    expect(await inspect(tree(t), base)).toEqual([
      { file: "a.ts", removed: ["old"], added: ["new"] },
    ]);
    await cleanup(s, t, true);
    expect(existsSync(tree(t))).toBe(false);
    expect(await git(dir, "rev-parse", "HEAD")).toEqual(base);
    expect(await git(dir, "branch", "--list", t.branch)).toBe("");
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
