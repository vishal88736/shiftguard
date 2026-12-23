import { redact } from "../state/journal.js";
import type { ApprovalItem, JournalEvent } from "../types.js";

export type NotifyChannel = "discord" | "slack";

export interface MorningDigest {
  shift: string;
  title: string;
  summary: string;
  statusLine: string;
  drafts: string[];
  reverts: string[];
  approvals: string[];
  advice?: string;
}

export interface NotifyResult {
  sent: NotifyChannel[];
  skipped: NotifyChannel[];
  failed: { channel: NotifyChannel; error: string }[];
}

const DISCORD_RE =
  /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const SLACK_RE =
  /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[A-Za-z0-9]+$/;

export function validWebhookUrl(channel: NotifyChannel, raw?: string): string {
  const value = raw?.trim() ?? "";
  if (!value) return "";
  const pattern = channel === "discord" ? DISCORD_RE : SLACK_RE;
  if (!pattern.test(value))
    throw Error("Invalid " + channel + " webhook URL");
  return value;
}

function clamp(lines: string[], maxLen: number): string {
  if (!lines.length) return "None recorded.";
  const out: string[] = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const add = line.length + (out.length ? 1 : 0);
    if (len + add > maxLen - 24) {
      out.push("…and " + (lines.length - i) + " more");
      break;
    }
    out.push(line);
    len += add;
  }
  return out.join("\n");
}

function formatPrLine(row: JournalEvent): string {
  const pr = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/.exec(
    row.detail,
  );
  const label = pr ? row.detail.replace(pr[0], "").trim() : row.detail;
  const safe = redact(label).slice(0, 120);
  return pr ? "• [PR #" + pr[1] + "](" + pr[0] + ") — " + safe : "• " + safe;
}

function formatSlackPrLine(line: string): string {
  return line.replaceAll(
    /\[([^\]]+)\]\((https:\/\/github\.com\/[^)]+)\)/g,
    "<$2|$1>",
  );
}

export function buildDigest(
  events: JournalEvent[],
  items: ApprovalItem[],
  advice = "",
): MorningDigest {
  const first = events[0];
  const last = events.at(-1);
  if (!first || !last) throw Error("No shift recorded");
  const of = (...kinds: string[]) =>
    events.filter((e) => kinds.includes(e.event));
  const drafts = of("VERIFIED");
  const reverts = of("REVERTED");
  const checks = of("CHECK");
  const passed = checks.filter((e) => e.detail.endsWith(" exit 0")).length;
  const span = ((Date.parse(last.at) - Date.parse(first.at)) / 60000).toFixed(
    1,
  );
  const cycles = new Set(of("CYCLE").map((e) => e.cycle)).size;
  const status = last.event === "FINISHED" ? "Finished" : "Incomplete";
  const target = of("START")[0]?.detail ?? "Unknown target";
  const gate = of("SONAR_MAIN").at(-1)?.detail ?? "unavailable";
  return {
    shift: first.shift,
    title: "Good morning from ShiftGuard",
    summary:
      drafts.length +
      " verified drafts · " +
      reverts.length +
      " reverted · " +
      items.length +
      " awaiting review",
    statusLine:
      status +
      " · " +
      target +
      " · " +
      cycles +
      " cycles · " +
      span +
      " min · Main gate " +
      gate +
      " · Checks " +
      passed +
      "/" +
      checks.length +
      " · " +
      of("RECOVERY").length +
      " recoveries",
    drafts: drafts.map(formatPrLine),
    reverts: reverts.map(formatPrLine),
    approvals: items.map(
      (a) => "• " + redact(a.file) + " — " + redact(a.reason),
    ),
    advice: advice.trim() ? redact(advice.trim()).slice(0, 160) : undefined,
  };
}

export function discordPayload(d: MorningDigest) {
  const fields = [
    { name: "Verified Draft PRs", value: clamp(d.drafts, 950), inline: false },
    {
      name: "Reverted (honest failures)",
      value: clamp(d.reverts, 950),
      inline: false,
    },
    { name: "Waiting for your call", value: clamp(d.approvals, 950), inline: false },
  ];
  if (d.advice)
    fields.push({ name: "Next action", value: d.advice, inline: false });
  return {
    embeds: [
      {
        title: d.title,
        description: "**" + d.summary + "**\n" + d.statusLine,
        color: 0x059669,
        fields,
        footer: { text: "Shift " + d.shift + " · Drafts only · Never merges" },
      },
    ],
  };
}

export function slackPayload(d: MorningDigest) {
  const blocks: Record<string, unknown>[] = [
    { type: "header", text: { type: "plain_text", text: d.title } },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*" + d.summary + "*\n" + d.statusLine,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          "*Verified Draft PRs*\n" +
          clamp(d.drafts.map(formatSlackPrLine), 2800),
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          "*Reverted (honest failures)*\n" +
          clamp(d.reverts.map(formatSlackPrLine), 2800),
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*Waiting for your call*\n" + clamp(d.approvals, 2800),
      },
    },
  ];
  if (d.advice) {
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: d.advice }],
    });
  }
  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: "Shift `" + d.shift + "` · Drafts only · Never merges",
      },
    ],
  });
  return { text: d.title + " — " + d.summary, blocks };
}

export async function sendDigest(
  digest: MorningDigest,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<NotifyResult> {
  const result: NotifyResult = { sent: [], skipped: [], failed: [] };
  const targets: readonly (readonly [NotifyChannel, string | undefined, unknown])[] = [
    ["discord", env.DISCORD_WEBHOOK_URL, discordPayload(digest)],
    ["slack", env.SLACK_WEBHOOK_URL, slackPayload(digest)],
  ];
  for (const [channel, rawUrl, body] of targets) {
    if (!rawUrl?.trim()) {
      result.skipped.push(channel);
      continue;
    }
    try {
      const url = validWebhookUrl(channel, rawUrl);
      const res = await fetchFn(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await res.arrayBuffer();
      if (!res.ok) throw Error("HTTP " + res.status);
      result.sent.push(channel);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      result.failed.push({ channel, error: redact(msg) });
    }
  }
  return result;
}
