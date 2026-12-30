# Contributing

Issues and pull requests are welcome. For anything beyond a small fix, open an issue first so the approach can be agreed before you write code. There is no contributor licence agreement: contributions are released under the [MIT licence](LICENSE).

To report a security problem, use **Report a vulnerability** on the repository's Security tab, not a public issue.

## Clean-room rule

Do not copy code from Apple or from other glass libraries, and do not add Apple assets (SF Symbols, system fonts, wallpapers). Reading how something works and writing your own version is fine.

## Setup

You need Node 24 and pnpm 12.

```sh
pnpm install
pnpm exec playwright install chromium webkit
```

The visual suite also drives desktop Safari, on macOS only. Turn on its Remote Automation once with `safaridriver --enable`.

## Commands

| Command | What it does |
|---|---|
| `pnpm storybook` | The docs and examples on `http://localhost:6006` |
| `pnpm test` | Unit tests. One file: `pnpm vitest run src/field.test.ts`; one test: add `-t "<name>"` |
| `pnpm typecheck` | Type checks everything |
| `pnpm build` | Writes the package to `dist/` |
| `pnpm check:node` | Imports the built package in Node and server-renders it. Run `pnpm build` first |
| `pnpm build-storybook` | Builds the docs to `storybook-static/` |
| `pnpm fixtures` | Builds the package and serves the visual fixtures. Their options are in [visual/AGENTS.md](visual/AGENTS.md) |
| `pnpm test:visual` | The visual suite on Playwright's Chromium and WebKit and on desktop Safari. One engine: `--project chromium`, `webkit` or `safari` |

Quit Safari before its checks: they launch it themselves, and all of them time out if it is already open. While they run, leave the Safari window uncovered: a covered window stops drawing frames, and the motion checks time out.

## Visual changes

Look at the result in both Chromium and Safari. Playwright's WebKit is close to Safari but not the same, so say in the pull request which browsers you checked.

Three pixel baselines guard the look in Chromium, on macOS and Linux alike. If you mean to change the look, run `pnpm test:visual --project chromium --update-snapshots`, inspect each new image, and commit it with the change.

Performance claims need a measured frame time on the engine in question. Safari runs SVG filters on the CPU, so the filtered area is the cost to watch.

## Pull requests

Branch from `develop` and open the pull request against it. Each one is squashed into a single commit.

Three checks run on every pull request: `checks` (types, unit tests, the build, server rendering on React 19 and 18, and the docs build) and the visual suite on Chromium and on Playwright's WebKit. `checks` and `visual (chromium)` must pass before a merge. `visual (webkit)` is not required, because GitHub cancels it when no Mac is free within 15 minutes. If it was cancelled, rerun it; if it failed, look into it before merging. Desktop Safari is not among the three, because its screenshots come back blank on the hosted Macs. If you change how the glass is drawn and have a Mac, run `pnpm test:visual --project safari` as well.

If the change affects people who use the package, add a changeset. `pnpm changeset` asks for the bump and a summary and writes the file. You can also write it by hand, as a Markdown file in `.changeset/` with any unused name.

```md
---
"liquid-glazz": patch
---

Keep the glass aligned when the page zooms.
```

While the version is 0.x, use `minor` for a breaking change and `patch` for everything else. The README's [Versioning](README.md#versioning) section says what counts as breaking. Changes to docs or tests alone need no changeset.

Code comments carry the reason for a decision, not a link to a discussion. Use the terms in [GLOSSARY.md](GLOSSARY.md).

## Releasing

For the maintainer. Before a beta or a stable release, quit Safari and run `pnpm test:visual` on a Mac. No pull request check covers desktop Safari, and WebKit may not have run.

1. **Betas** are published from `develop` with the `Beta` workflow: `gh workflow run beta.yml --ref develop`, or **Run workflow** on the Actions tab. It refuses to run if the `version` in `package.json` differs from the one on `main`, which means step 4 was missed.
2. **A stable release** starts with a pull request from `develop` to `main`, merged with a merge commit.
3. A "Version Packages" pull request then opens on `main`. Its checks wait until you press **Approve workflows to run** on it, again after each update. If the button is missing or does nothing, find the waiting run with `gh run list --branch changeset-release/main` and approve it with `gh api -X POST repos/BYKHD/liquid-glazz/actions/runs/<run id>/approve`. Merging it, also with a merge commit, publishes the release.

   If that `Release` run fails, look at npm before merging anything else into `main`. If npm does not have the version, rerun the failed job. If it does, a rerun turns green without creating the tag, so create it with `gh release create vX.Y.Z --target <merge commit of the version pull request>`.
4. Bring the new version back: `gh pr create --base develop --head main`, merged with a merge commit. If it conflicts, merge `main` into a short-lived branch from `develop` and open the pull request from there.

**Urgent fixes** can skip `develop` when it holds work that is not ready to ship: branch from `main`, open the pull request against `main` with a changeset, then follow steps 3 and 4.
