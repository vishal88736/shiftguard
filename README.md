# ShiftGuard

An overnight maintenance crew for a trusted external TypeScript repository. ShiftGuard checks real findings, prepares small repairs in Git worktrees and leaves successful candidates as **drafts**. It never merges.

## Open the shift desk

Run `npm ci --ignore-scripts` followed by `npm run ui`, then visit [the homepage](http://127.0.0.1:4317) or go straight to [the shift desk](http://127.0.0.1:4317/desk). Pip is the interactive night owl. Try clicking or focusing Pip and pressing Enter. The read-only desk refreshes the latest shift every ten seconds. Use Activity to follow handoffs, Drafts for reviewed links, Approvals for blocked work and Morning report for the Markdown handover. A fresh checkout shows an empty desk. No API credentials are required to view it. Keep the server on loopback.

## Tool disclosure

Tirion is the coding worker and was used locally with Ollama Gemma to fix the [three workflow findings](https://github.com/vishal88736/shiftguard/commit/974cc66) from SonarQube Cloud. Tirion also drafted the result parser and edited the report headings. The workflow edit landed before the session timed out, and the report edit reached the step limit. Codex reviewed the diffs, corrected the generated parser using captured CLI responses and ran the verification suite. Codex CLI scaffolded the project, implemented the initial Omega workflow, tools, recovery harness and tests, and built the local interface with the UI/UX Pro Max skill. Local Gemma can also suggest a review action from aggregate counts. It has no policy or execution authority.

## Setup

Use Linux, Node 22.18+ and npm, Git with a configured commit identity and noninteractive push access, authenticated GitHub CLI, and [Tirion](https://www.tirioncode.com/reference/reference/cli/). Use a dedicated least-privilege account with access to the target. A worktree isolates changes but shares Git metadata and does not sandbox commands. Use only a trusted target in a disposable environment. Set Tirion permissions to restrict writes to the worktree and deny shell/network actions outside the repair. Do not store secrets in tracked files.

```sh
cd ~/shiftguard
npm ci --ignore-scripts
cp -n .env.example .env
chmod 600 .env
gh auth status
tirion --version
tirion --help
tirion doctor --json
npm run brief:check
npm run verify
npm run test:pull-the-plug
```

Fill in the local .env file before running doctor.

| Variable | Required value |
|---|---|
| TARGET_REPO_PATH | Absolute path of a separate clean checkout on main with dependencies already installed |
| TARGET_REPO_SLUG | owner/repo matching the GitHub origin |
| TARGET_SONAR_PROJECT_KEY | External project's SonarQube Cloud key |
| SONAR_TOKEN | Read access to target issues and gates |
| GEMMA_MODEL | Optional local Ollama model, blank disables suggestions |

The example is configured for a running Ollama service with `gemma4:e4b` on loopback. Run `ollama pull gemma4:e4b` if the model is absent. With offline Tirion and the local Gemma profile, ShiftGuard starts a temporary loopback endpoint for each worker. It sets the Ollama chat request's `think` flag to false and temperature to zero, relays the original stream, and closes when the worker exits. The installed Tirion version omitted the flag with `--reasoning-effort off`. To use a different configured Tirion provider, remove the example's `TIRION_*` and `OLLAMA_*` settings.

The target needs a package-lock.json or pnpm-lock.yaml, npm scripts named lint, typecheck and test, and SonarQube Cloud analysis on draft PRs. Worktrees use `npm ci --ignore-scripts` or `pnpm install --frozen-lockfile --ignore-scripts --prefer-offline`. Install the target’s package manager and verify its frozen install works. The example sets `SHIFT_DNS_ORDER=ipv4first` for hosts with unreliable IPv6. GitHub credentials must permit creating and closing drafts and pushing and deleting ShiftGuard branches. Authorize these actions before starting. The default settings allow one task every 20 minutes for 380 minutes.

```sh
npm run doctor
# One real cycle can push a branch and open a draft
npm run shift:once
# After reviewing the live result
npm run shift:start
# On demand, in another terminal
npm run report
```

A one-cycle run has a separate shift ID. The desk and report show the most recent ID. Move completed smoke artifacts into an ignored local archive if you need separate raw log files. Keep the host awake and connected. Use a persistent terminal session. Restart the same command from this directory to recover an interrupted run. A completed shift starts a new ID on the next launch. Do not edit policy or change targets during recovery. Run the crash demonstration separately from the uninterrupted competition shift.

## Four Omega agents

The [Omega cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) recipes 39, 41 and 52 informed checkpointing, scheduling and worker supervision. Omega core's AgentWorkflowRunner runs four agent nodes with deterministic local providers and typed task state. A disk-backed FileMemoryStore remembers verified task IDs. The scheduler and bounded subprocess supervisor are implemented in TypeScript. The SDK is installed alongside core and memory.

1. Scout runs baseline checks and fetches OPEN and CONFIRMED findings and main gate status. It prioritizes low-risk source changes. Empty cycles still record health checks.
2. Policy Gate reads shift-brief.md using a strict three-sentence grammar. Edit the file and line counts or the protected prefixes joined by “and”. Hard limits of three files and 100 lines cannot be raised. The active policy is saved to .shiftguard/active-policy.json. Protected paths, test edits, suppression comments and unrequested edits go to human review.
3. Fixer creates shiftguard/<shift>/<task> and invokes Tirion with --cd, --prompt, --format result-json, --prompt-permission-mode fail-on-ask and --timeout 300. One connection retry is allowed. The tested CLI returns a successful exit with `exit_classification=success` and `outcome.status=completed`. Only read_slice and apply_patch are enabled. Actual denial counters send the task to review. Usage comes from `usage.session.input_tokens`, `output_tokens` and `estimated_usd_micros`. Unknown results fail closed.
4. Verifier checks the staged diff and requires all three local checks to pass. It commits, pushes, opens a draft, polls the target PR quality gate for up to five minutes and checks the draft head. Failed candidates are cleaned up. Incomplete cleanup goes to review. A passing gate is evidence of passing checks, not proof that every original finding disappeared.

## Recovery and evidence

Each step writes an atomic checkpoint with fsync and rename, including Omega progress, branch, commit and PR receipts. A PID lock prevents overlapping local shifts. If an interrupted worker has no receipt, review its worktree instead of risking a duplicate repair. The pull-the-plug command uses a real Omega process, SIGKILL and a deterministic worker in temporary storage. It asserts recovery at diff inspection and exactly one worker call. This is a recovery test, separate from live sponsor evidence.

Inspect runs/night-shift.log, runs/night-shift.jsonl, runs/approvals.json and runs/morning-report.md. Missing usage is labeled unavailable. An optional local suggestion is labeled separately. Inspect timestamps and interruptions before claiming six continuous hours. Review and redact evidence before publishing. Generated state is ignored by Git.

## Submission quality

Import vishal88736/shiftguard into SonarQube Cloud. Confirm the organization and project key in sonar-project.properties and set the repository Actions secret SONAR_TOKEN for scanning. Use CI analysis with the event gate unchanged. The submission workflow imports LCOV and waits for the gate. Run npm test -- --coverage locally. Confirm the actual main revision in Cloud before submitting. Local test results do not establish a remote quality gate.

Apache-2.0 · Copyright 2026 Vishal Agrawal
