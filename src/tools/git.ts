import { spawn } from "node:child_process";
import { existsSync, realpathSync, lstatSync } from "node:fs";
import { resolve, isAbsolute } from "node:path";
import type { Checkpoint, Settings, Task } from "../types.js";
import type { Change } from "../agents/policy-gate.js";
import { save } from "../state/checkpoint.js";
export function run(
  bin: string,
  args: string[],
  cwd = process.cwd(),
  timeout = 120000,
  extra: NodeJS.ProcessEnv = {},
) {
  const env = {
    ...process.env,
    ...extra,
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
    CI: "true",
  };
  for (const k of Object.keys(env))
    if (/SONAR|TOKEN|SECRET|PASSWORD|API_KEY|GIT_DIR|GIT_WORK_TREE/i.test(k))
      Reflect.deleteProperty(env, k);
  return new Promise<{ code: number; out: string; err: string }>((ok, fail) => {
    const child = spawn(bin, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let out = "",
      err = "",
      overflow = false;
    function kill() {
      if (child.pid)
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          /* already exited */
        }
    }
    const timer = setTimeout(kill, timeout);
    child.stdout.on("data", (b) => {
      out += b;
      if (out.length > 2000000) {
        overflow = true;
        kill();
      }
    });
    child.stderr.on("data", (b) => {
      err = (err + b).slice(-8000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      fail(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (overflow || code === null)
        fail(Error(bin + " interrupted or output limit"));
      else ok({ code, out, err });
    });
  });
}
export async function command(bin: string, args: string[], cwd?: string) {
  const r = await run(bin, args, cwd);
  if (r.code) throw Error(bin + " " + args[0] + " failed (" + r.code + ")");
  return r.out.trim();
}
export const git = (cwd: string, ...args: string[]) =>
  command("git", ["-c", "core.hooksPath=/dev/null", ...args], cwd);
export const tree = (t: Task) => resolve(".shiftguard/worktrees", t.id);
export async function validate(s: Settings) {
  if (
    !isAbsolute(s.repo) ||
    !/^[-\w.]+\/[-\w.]+$/.test(s.slug) ||
    !s.key ||
    !s.token
  )
    throw Error("Configure target and Sonar credentials");
  const root = realpathSync(s.repo);
  if (
    root === process.cwd() ||
    root.startsWith(process.cwd() + "/") ||
    process.cwd().startsWith(root + "/") ||
    (await git(root, "rev-parse", "--show-toplevel")) !== root
  )
    throw Error("External Git root required");
  const url = await git(root, "remote", "get-url", "--push", "origin");
  if (
    !["git@github.com:", "https://github.com/"].some(
      (prefix) => url.replace(/\.git$/, "") === prefix + s.slug,
    )
  )
    throw Error("Target origin mismatch");
  if (
    (await git(root, "status", "--porcelain")) ||
    (await git(root, "branch", "--show-current")) !== "main"
  )
    throw Error("Use clean target main");
}
export function dependencyCommand(dir: string): [string, string[]] {
  if (existsSync(resolve(dir, "package-lock.json")))
    return ["npm", ["ci", "--ignore-scripts", "--no-audit"]];
  if (existsSync(resolve(dir, "pnpm-lock.yaml")))
    return [
      "pnpm",
      ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline"],
    ];
  throw Error("A supported lockfile is required");
}
export async function prepare(s: Settings, c: Checkpoint, t: Task) {
  t.branch = "shiftguard/" + c.shift + "/" + t.id;
  save(c);
  const dir = tree(t);
  if (!existsSync(dir)) {
    const existing = await git(s.repo, "branch", "--list", t.branch);
    await git(
      s.repo,
      "worktree",
      "add",
      ...(existing ? [dir, t.branch] : ["-b", t.branch, dir, c.base]),
    );
  }
  if (
    (await git(dir, "branch", "--show-current")) !== t.branch ||
    (await git(dir, "rev-parse", "HEAD")) !== c.base
  )
    throw Error("Unexpected worktree");
  const source = resolve(dir, t.file);
  if (
    !source.startsWith(dir + "/") ||
    realpathSync(source) !== source ||
    !lstatSync(source).isFile()
  )
    throw Error("Unsafe source");
  const [manager, args] = dependencyCommand(dir);
  await command(manager, args, dir);
}
export async function inspect(dir: string, base: string): Promise<Change[]> {
  await git(dir, "add", "-A");
  const diff = await git(
    dir,
    "diff",
    "--cached",
    "--no-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "-U0",
    base,
  );
  if (
    /^(?:deleted file|new file|old mode|new mode|Binary files|Submodule )/m.test(
      diff,
    )
  )
    return [{ file: "unsupported", added: [], removed: [] }];
  const changes: Change[] = [];
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      changes.push({ file: "", added: [], removed: [] });
      continue;
    }
    const d = changes.at(-1);
    if (!d) continue;
    if (!d.file && line.startsWith("+++ b/")) d.file = line.slice(6);
    else if (d.file && line.startsWith("+")) d.added.push(line.slice(1));
    else if (d.file && line.startsWith("-")) d.removed.push(line.slice(1));
  }
  return changes;
}
export async function cleanup(s: Settings, t: Task, rollback: boolean) {
  if (!t.branch) return;
  if (rollback && t.pr) {
    const state = await command("gh", [
      "pr",
      "view",
      String(t.pr),
      "--repo",
      s.slug,
      "--json",
      "state",
      "--jq",
      ".state",
    ]);
    if (state === "OPEN")
      await command("gh", [
        "pr",
        "close",
        String(t.pr),
        "--repo",
        s.slug,
        "--comment",
        t.reason ?? "Verification failed",
      ]);
  }
  if (rollback && t.sha) {
    const ref = "refs/heads/" + t.branch;
    const remote = await git(s.repo, "ls-remote", "origin", ref);
    if (remote.startsWith(t.sha + "\t"))
      await git(
        s.repo,
        "push",
        "--force-with-lease=" + ref + ":" + t.sha,
        "origin",
        ":" + ref,
      );
    else if (remote) throw Error("Remote changed, manual review required");
  }
  if (existsSync(tree(t)))
    await git(s.repo, "worktree", "remove", "--force", tree(t));
  if (rollback && (await git(s.repo, "branch", "--list", t.branch)))
    await git(s.repo, "branch", "-D", t.branch);
}
export async function draft(s: Settings, c: Checkpoint, t: Task) {
  if (!t.branch) throw Error("Missing branch");
  const dir = tree(t);
  if ((await git(dir, "branch", "--show-current")) !== t.branch)
    throw Error("Branch changed");
  if (!t.sha) {
    t.intent = "commit";
    save(c);
    if ((await git(dir, "rev-parse", "HEAD")) === c.base)
      await git(
        dir,
        "commit",
        "-m",
        "fix: address " + (t.rule ?? t.id) + " in " + t.file,
      );
    t.sha = await git(dir, "rev-parse", "HEAD");
    save(c);
  }
  if (!t.pushed) {
    t.intent = "push";
    save(c);
    await git(dir, "push", "origin", t.sha + ":refs/heads/" + t.branch);
    t.pushed = true;
    save(c);
  }
  if (t.pr) return;
  const args = ["--repo", s.slug, "--head", t.branch, "--base", "main"];
  const existing = await command("gh", [
    "pr",
    "list",
    ...args,
    "--state",
    "all",
    "--json",
    "url",
    "--jq",
    ".[0].url // empty",
  ]);
  t.intent = "draft";
  save(c);
  t.url =
    existing ||
    (await command("gh", [
      "pr",
      "create",
      ...args,
      "--draft",
      "--title",
      "ShiftGuard · " + (t.rule ?? t.id) + " in " + t.file,
      "--body",
      "Tirion prepared a maintenance change in " +
        t.file +
        ". Local lint, types and tests passed. Review the diff and the SonarQube PR gate before merging.\n\nShiftGuard task " +
        t.id,
    ]));
  t.pr = Number(t.url.split("/").at(-1));
  if (!Number.isSafeInteger(t.pr) || !t.pr) throw Error("Invalid PR receipt");
  save(c);
}
