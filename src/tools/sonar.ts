import type { Settings } from "../types.js";
async function request<T>(
  s: Settings,
  path: string,
  query: Record<string, string>,
): Promise<T> {
  const response = await fetch(
    "https://sonarcloud.io/api/" + path + "?" + new URLSearchParams(query),
    {
      headers: { Authorization: "Bearer " + s.token },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    },
  );
  if (!response.ok) throw Error("Sonar " + path + " HTTP " + response.status);
  return response.json() as Promise<T>;
}
interface Issue {
  key: string;
  component: string;
  rule: string;
  message: string;
  line?: number;
  type: string;
  severity: string;
}
export async function issues(s: Settings) {
  const result: Issue[] = [];
  for (let page = 1; page <= 20; page++) {
    const data = await request<{ issues: Issue[]; paging: { total: number } }>(
      s,
      "issues/search",
      {
        componentKeys: s.key,
        statuses: "OPEN,CONFIRMED",
        resolved: "false",
        ps: "500",
        p: String(page),
      },
    );
    result.push(...data.issues);
    if (result.length >= data.paging.total) break;
  }
  return result;
}
export async function baseline(s: Settings) {
  const status = await gate(s);
  if (status !== "OK" && status !== "ERROR")
    throw Error(
      "Target has no completed main quality gate. Run its scanner first.",
    );
  return status;
}
export async function gate(s: Settings, pr?: number) {
  const data = await request<{ projectStatus: { status: string } }>(
    s,
    "qualitygates/project_status",
    { projectKey: s.key, ...(pr ? { pullRequest: String(pr) } : {}) },
  );
  return data.projectStatus.status;
}
