import { it, expect, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { config } from "../src/config.js";
import { git, tree, validate, run } from "../src/tools/git.js";
import { baseline, gate } from "../src/tools/sonar.js";
import { restore, cycle, schedule } from "../src/omega/scheduler.js";
import { live } from "../src/omega/crew.js";
import { report } from "../src/report.js";
import { save } from "../src/state/checkpoint.js";
import { fix } from "../src/agents/tirion-fixer.js";
import type { Task } from "../src/types.js";
function fixture() {
  const cwd = process.cwd(),
    dir = mkdtempSync(tmpdir() + "/shiftguard-");
  const s = {
    ...config(),
    repo: dir + "/target",
    slug: "fixture/sample",
    token: crypto.randomUUID(),
    key: "project",
  };
  for (const name of ["app", "target", "bin"]) mkdirSync(dir + "/" + name);
  process.chdir(dir + "/app");
  vi.stubEnv("PATH", dir + "/bin:" + process.env.PATH);
  vi.stubEnv("GEMMA_MODEL", "");
  return {
    s,
    dir,
    clean: () => {
      process.chdir(cwd);
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
function binary(path: string, source: string) {
  writeFileSync(path, "#!/usr/bin/env node\n" + source, { mode: 0o700 });
}
async function target(repo: string, dir: string) {
  await git(repo, "init", "-b", "main");
  await git(repo, "config", "user.email", "fixture@example.invalid");
  await git(repo, "config", "user.name", "Fixture");
  await git(
    repo,
    "remote",
    "add",
    "origin",
    "https://github.com/fixture/sample.git",
  );
  writeFileSync(repo + "/a.ts", "old\n");
  writeFileSync(
    repo + "/package.json",
    JSON.stringify({
      name: "fixture",
      version: "1.0.0",
      scripts: { lint: "node -v", typecheck: "node -v", test: "node -v" },
    }),
  );
  writeFileSync(
    repo + "/package-lock.json",
    JSON.stringify({ name: "fixture", lockfileVersion: 3, packages: {} }),
  );
  writeFileSync(repo + "/.gitignore", "node_modules/\n");
  await git(repo, "add", ".");
  await git(repo, "commit", "-m", "baseline");
  await git(dir, "init", "--bare", "remote.git");
  binary(
    dir + "/bin/tirion",
    "require('node:fs').writeFileSync('a.ts','new\\n');console.log(JSON.stringify({exit_classification:'success',outcome:{status:'completed'},permissions:{mode:'fail-on-ask',denied:0},usage:{session:{input_tokens:5,output_tokens:2}}}))",
  );
  binary(
    dir + "/bin/gh",
    "const args=process.argv.slice(2)\nif(args[1]==='create')console.log('https://github.com/fixture/sample/pull/42')\nif(args[1]==='view')console.log(args.includes('state')?'OPEN':require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:require('node:fs').readdirSync('.shiftguard/worktrees').map(x=>'.shiftguard/worktrees/'+x)[0],encoding:'utf8',stdio:['ignore','pipe','pipe']}))",
  );
}
it.each(["OK", "ERROR"])(
  "exercises local Git push, draft fixture and %s gate",
  async (status) => {
    const { s, dir, clean } = fixture();
    try {
      await target(s.repo, dir);
      vi.stubGlobal("fetch", async (url: string) =>
        Response.json(
          url.includes("issues/search")
            ? {
                issues: [
                  {
                    key: "issue",
                    component: "project:a.ts",
                    rule: "rule",
                    message: "problem",
                    type: "CODE_SMELL",
                    severity: "MINOR",
                  },
                ],
                paging: { total: 1 },
              }
            : { projectStatus: { status } },
        ),
      );
      const c = restore(s);
      await cycle(c, s, {
        ...live,
        scout: async (settings, state) => {
          const found = await live.scout(settings, state);
          await git(s.repo, "remote", "set-url", "origin", dir + "/remote.git");
          return found;
        },
      });
      const t = c.tasks[0]!;
      expect(t.status, t.reason).toBe(
        status === "OK" ? "VERIFIED" : "REVERTED",
      );
      expect(t.pr).toBe(42);
      expect(existsSync(tree(t))).toBe(false);
      expect(
        Boolean(
          await git(s.repo, "ls-remote", "origin", "refs/heads/" + t.branch),
        ),
      ).toBe(status === "OK");
      expect(readFileSync(s.repo + "/a.ts", "utf8")).toBe("old\n");
      await report();
      const text = readFileSync("runs/morning-report.md", "utf8");
      expect(text).toContain("Tokens 7");
      expect(text).toContain("unavailable");
      expect(text).toContain("pull/42");
      await expect(validate(s)).rejects.toThrow("origin mismatch");
    } finally {
      clean();
    }
  },
  20000,
);
it("recovers an empty shift, reports errors and skips an uncertain worker", async () => {
  const { s, clean } = fixture();
  try {
    const c = restore(s);
    expect(restore(s).recoveryCount).toBe(1);
    expect(() => restore({ ...s, key: "other" })).toThrow();
    const t: Task = {
      id: "uncertain",
      status: "IN_PROGRESS",
      file: "src/a.ts",
      done: [],
      intent: "worker",
      evidence: "",
    };
    const worker = vi.fn(async () => ({ kind: "ok" as const }));
    await fix(c, t, worker);
    expect(worker).not.toHaveBeenCalled();
    const retry = { ...t, id: "retry", intent: undefined };
    await fix(
      c,
      retry,
      vi
        .fn()
        .mockResolvedValueOnce({ kind: "retry" })
        .mockResolvedValue({ kind: "ok" }),
    );
    expect(retry.attempts).toBe(2);
    vi.stubGlobal("fetch", async () =>
      Response.json({ projectStatus: { status: "NONE" } }),
    );
    await expect(baseline(s)).rejects.toThrow("no completed main quality gate");
    vi.stubGlobal("fetch", async () => new Response("", { status: 401 }));
    await expect(gate(s)).rejects.toThrow("401");
    await expect(run("missing-fixture-executable", [])).rejects.toThrow();
    c.start = Date.now() - s.duration * 60000 + 300;
    c.next = Date.now();
    save(c);
    await schedule(s);
    expect(readFileSync("runs/morning-report.md", "utf8")).toContain(
      "CYCLE_ERROR",
    );
  } finally {
    clean();
  }
});
