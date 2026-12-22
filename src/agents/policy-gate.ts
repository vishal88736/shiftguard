import type { ShiftPolicy } from "../types.js";
export function risk(file: string, p: ShiftPolicy) {
  const path = file.toLowerCase();
  if (
    !/^[\w./-]+\.[cm]?[jt]sx?$/.test(path) ||
    path.startsWith("/") ||
    path.includes("..") ||
    path.split("/").some((part) => part.startsWith("."))
  )
    return "outside allowed source paths";
  if (
    /auth|payment|secret|credential|token|password|key|lockfile|\.lock|\.env|\.github|sonar-project|config/.test(
      path,
    )
  )
    return "protected path";
  if (/(?:^|[./_-])(?:specs?|tests?|__tests__)(?:$|[./_-])/.test(path))
    return "test edit requires review";
  if (
    p.protected.some((prefix) =>
      ("/" + path).includes("/" + prefix.toLowerCase()),
    )
  )
    return "brief restriction";
  return "";
}
export interface Change {
  file: string;
  added: string[];
  removed: string[];
}
export function guard(changes: Change[], p: ShiftPolicy) {
  if (!changes.length) return "empty diff";
  if (
    changes.length > p.files ||
    changes.reduce((n, d) => n + d.added.length + d.removed.length, 0) > p.lines
  )
    return "change cap";
  for (const d of changes) {
    const reason = risk(d.file, p);
    if (reason) return reason;
    if (/test|spec|__tests__/i.test(d.file)) return "test edit requires review";
    if (d.removed.some((s) => /\b(?:assert|expect|it|test|describe)\b/.test(s)))
      return "assertion removal";
    if (
      d.added.some((s) =>
        /eslint-disable|nosonar|\.skip\b|\.only\b|\.todo\b|@ts-ignore|@ts-nocheck|xit\(|xtest\(/i.test(
          s,
        ),
      )
    )
      return "suppression";
  }
  return "";
}
