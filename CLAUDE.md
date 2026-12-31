# Working agreements

- If a request can be read more than one way, say which reading you took. Ask first when the wrong one would be hard to undo.
- Keep a change to what the task needs, in the style of the code around it. Report unrelated problems instead of fixing them, so the diff stays easy to review.
- When two patterns in the code conflict, follow the newer or better-tested one and say which you left behind, because a blend gives the next reader a third pattern.
- Write tests that fail when the behavior they protect breaks, and let the test name say why that behavior matters.
- Fix lint warnings as well as errors before a change merges. `warn` only means the rule shouldn't interrupt work in progress.
- Write prose in Markdown, code comments, commits and PR descriptions as one soft-wrapped line per paragraph, because hard-wrapped text reflows badly and makes noisy diffs.
- When you report back, say what you skipped, what failed and what you didn't verify. A silent gap costs more to find later.
- When repeated attempts to work something out get nowhere, step back and search online, because someone has usually hit and documented the same problem.
- Write in plain terms: Simplified Technical English (ASD-STE100), guided by Zinsser's clarity, simplicity, brevity and humanity. That means one clear thought per sentence, no jargon or clutter, and a warm, honest voice.

# Releases

Releases are managed by Bumpy, so every PR needs a bump file: `yarn bumpy add --packages "vscode-jisho:minor" --message "…" --name "my-change"`, or `--empty` when nothing ships. Update it as the PR grows, because its text becomes the changelog. `.bumpy/README.md` has the details.

# This project's known hazards

Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the runtimes, the bridge, the state machines, the data and release pipelines, and where each invariant is enforced. Each hazard below cost a debugging session here; the link is where its guard lives.

- **Two runtimes.** The extension host is VS Code 1.145's Node 24.22; the webview is Chromium 148. `Uint8Array.fromBase64` exists only in Chromium (and Node 25+), and Vitest runs a webview `.ts` spec under Node unless it is listed in `BROWSER_ONLY` ([vite.config.ts](vite.config.ts)). The deopt gate runs on Node 26 for the same reason ([ci.yml](.github/workflows/ci.yml), `deopt` job).
- **The dictionaries run in a worker thread, where `vscode` does not exist.** Nothing the worker imports may import it ([`scripts/__tests__/packaging.spec.ts`](scripts/__tests__/packaging.spec.ts)), and what crosses must be plain data ([docs/CONVENTIONS.md](docs/CONVENTIONS.md)).
- **Windows cannot replace or delete an open file**, and Linux and macOS hide every bug of this kind. An update closes the old handle immediately before its rename ([src/host/lifecycle.ts](src/host/lifecycle.ts), `update`); closing a dictionary ends its worker ([src/host/remote.ts](src/host/remote.ts)); the data build writes `<db>.building` and then renames ([scripts/build-data.ts](scripts/build-data.ts)).
- **Yarn quarantines a new package version for three days.** `--no-time-gate` works on `yarn add` and `yarn up` but not on `install`, so a too-fresh dependency passes locally and breaks CI. Exceptions go in `npmPreapprovedPackages` ([.yarnrc.yml](.yarnrc.yml)).
- **`dictionary-latest` belongs to every version already published.** 0.1–0.3 download it and need schema 6 exactly, so it is frozen there. A schema change bumps `SCHEMA_VERSION` and publishes to its own tag ([src/shared/schema.ts](src/shared/schema.ts), [scripts/data-builds.ts](scripts/data-builds.ts)); the drift guard fails until it does ([`src/shared/__tests__/schema.spec.ts`](src/shared/__tests__/schema.spec.ts)).
- **Bumping Lindera changes the tokenizer dictionary's format and file layout.** Re-run `vp run build:tokenizer-dict` after any bump; it checks the files it expects ([scripts/build-tokenizer-dict.ts](scripts/build-tokenizer-dict.ts)).
- **`vp build` builds only the webview; `vp pack` builds the host, the dictionary worker and the Markdown preview's script.** A stale host fails a new request with "Rebuild it with `vp pack`", and `remote.spec.ts` runs the BUILT worker ([CONTRIBUTING.md](CONTRIBUTING.md)).
- **Never run `bumpy ci …` from a local shell**, not even to read its help: `vp dlx @varlock/bumpy ci release -- --help` ran a real release and force-pushed the version PR. It belongs in [release.yml](.github/workflows/release.yml); read Bumpy's options with `vp dlx -s @varlock/bumpy help`.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.

<!--VITE PLUS END-->
