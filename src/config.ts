import { existsSync, readFileSync } from "node:fs";
import type { Settings, ShiftPolicy } from "./types.js";
export function compile(text: string): ShiftPolicy {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((s) => s && !s.startsWith("#"));
  const caps = /^Change at most (\d+) files and (\d+) lines per task\.$/.exec(
    lines[0] ?? "",
  );
  const paths = /^Protect ([\w/.-]+(?: and [\w/.-]+)*)\.$/.exec(lines[1] ?? "");
  if (
    !caps ||
    !paths?.[1] ||
    lines.length !== 3 ||
    lines[2] !== "Never merge automatically." ||
    !Number(caps[1]) ||
    !Number(caps[2])
  )
    throw Error("Invalid shift brief");
  return {
    files: Math.min(3, Number(caps[1])),
    lines: Math.min(100, Number(caps[2])),
    autoMerge: false,
    protected: paths[1].split(" and "),
  };
}
export function config(): Settings {
  if (!process.env.VITEST && existsSync(".env")) process.loadEnvFile();
  const env = process.env;
  if (env.AUTO_MERGE && env.AUTO_MERGE !== "false")
    throw Error("Auto merge forbidden");
  function positive(name: string, fallback: number) {
    const n = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1) throw Error("Invalid " + name);
    return n;
  }
  return {
    repo: env.TARGET_REPO_PATH ?? "",
    slug: env.TARGET_REPO_SLUG ?? "",
    key: env.TARGET_SONAR_PROJECT_KEY ?? "",
    token: env.SONAR_TOKEN ?? "",
    duration: positive("SHIFT_DURATION_MINUTES", 380),
    interval: positive("SHIFT_INTERVAL_MINUTES", 20),
    limit: positive("MAX_TASKS_PER_CYCLE", 1),
    policy: compile(readFileSync("shift-brief.md", "utf8")),
  };
}
