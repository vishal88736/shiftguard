# ShiftGuard

An overnight maintenance crew for a trusted external TypeScript repository. ShiftGuard checks real findings, prepares small repairs in Git worktrees and leaves successful candidates as **drafts**. It never merges.

## Tool disclosure

Codex CLI scaffolded this greenfield project and implemented the initial workflow, adapters, recovery harness and tests. Tirion is the designated primary coding agent for further development and the only production repair worker. It was unavailable during bootstrap. Record actual Tirion development and live verification before claiming competition readiness. Local Ollama Gemma (gemma4:e4b) helped with report wording and can suggest a review action from aggregate counts only. It has no policy or execution authority.

## Setup

Use Linux, Node 22.18+ and npm, Git with a configured commit identity and noninteractive push access, authenticated GitHub CLI, and [Tirion](https://www.tirioncode.com/reference/reference/cli/). Use a dedicated least-privilege account with access to the target. A worktree isolates changes but shares Git metadata and does not sandbox commands. Use only a trusted target in a disposable environment. Set Tirion permissions to restrict writes to the worktree and deny shell/network actions outside the repair. Do not store secrets in tracked files.

```sh
cd ~/shiftguard
npm ci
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

The target needs a package-lock.json, npm scripts named lint, typecheck and test, and SonarQube Cloud analysis on draft PRs. The worktree uses npm ci --ignore-scripts. Ensure the target supports this. GitHub credentials must permit creating and closing drafts and pushing and deleting ShiftGuard branches. Authorize these actions before starting. The default settings allow one task every 20 minutes for 380 minutes.

```sh
npm run doctor
npm run shift:start
# On demand, in another terminal
npm run report
```

Keep the host awake and connected. Use a persistent terminal session. Restart the same command from this directory to recover an interrupted run. A completed shift starts a new ID on the next launch. Do not edit policy or change targets during recovery. Run the crash demonstration separately from the uninterrupted competition shift.

## Four Omega agents

The [Omega cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) recipes 39, 41 and 52 informed checkpointing, scheduling and worker supervision. Omega core's AgentWorkflowRunner runs four agent nodes with deterministic local providers and typed task state. A disk-backed FileMemoryStore remembers verified task IDs. The scheduler and bounded subprocess supervisor are implemented in TypeScript. The SDK is installed alongside core and memory.

1. Scout runs baseline checks and fetches OPEN and CONFIRMED findings and main gate status. It prioritizes low-risk source changes. Empty cycles still record health checks.
2. Policy Gate reads shift-brief.md using a strict three-sentence grammar. Edit the file and line counts or the protected prefixes joined by “and”. Hard limits of three files and 100 lines cannot be raised. The active policy is saved to .shiftguard/active-policy.json. Protected paths, test edits, suppression comments and unrequested edits go to human review.
3. Fixer creates shiftguard/<shift>/<task> and invokes Tirion with --cd, --prompt, --format result-json, --prompt-permission-mode fail-on-ask and --timeout 300. One connection retry is allowed. The parser expects exit_classification and optional usage.total_tokens and usage.cost_usd. Confirm these fields against the installed version before a live run. Unknown results fail closed.
4. Verifier checks the staged diff and requires all three local checks to pass. It commits, pushes, opens a draft, polls the target PR quality gate for up to five minutes and checks the draft head. Failed candidates are cleaned up. Incomplete cleanup goes to review. A passing gate is evidence of passing checks, not proof that every original finding disappeared.

## Recovery and evidence

Each step writes an atomic checkpoint with fsync and rename, including Omega progress, branch, commit and PR receipts. A PID lock prevents overlapping local shifts. If an interrupted worker has no receipt, review its worktree instead of risking a duplicate repair. The pull-the-plug command uses a real Omega process, SIGKILL and a deterministic worker in temporary storage. It asserts recovery at diff inspection and exactly one worker call. This is a recovery test, separate from live sponsor evidence.

Inspect runs/night-shift.log, runs/night-shift.jsonl, runs/approvals.json and runs/morning-report.md. Missing usage is labeled unavailable. An optional local suggestion is labeled separately. Inspect timestamps and interruptions before claiming six continuous hours. Review and redact evidence before publishing. Generated state is ignored by Git.

## Submission quality

Import vishal88736/shiftguard into SonarQube Cloud. Confirm the organization and project key in sonar-project.properties and set the repository Actions secret SONAR_TOKEN for scanning. Use CI analysis with the event gate unchanged. The submission workflow imports LCOV and waits for the gate. Run npm test -- --coverage locally. Confirm the actual main revision in Cloud before submitting. Local test results do not establish a remote quality gate.

Apache-2.0 · Copyright 2026 Vishal Agrawal
