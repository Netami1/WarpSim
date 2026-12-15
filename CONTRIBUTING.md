# Contributing to WarpSim

Bug reports and print results are the most useful contributions: use the
[issue forms](https://github.com/Netami1/WarpSim/issues/new/choose). For code, the rules below keep `main`
releasable and the changelog readable.

## Branches and pull requests

- `main` is protected: every change goes through a pull request, and CI (`test and build`, and the PR title
  check) must pass before it merges.
- Work on a short-lived branch named after its type: `feat/…`, `fix/…`, `calib/…`, `docs/…`, `ci/…`.
- Pull requests are **squash-merged**. The PR title becomes the one commit on `main`, so the commits on your
  branch can be anything; the title is what counts.
- Run `npm test` and `npm run build` before opening the PR. Calibration-sensitive changes: also
  `node calibration/verdict.mjs`.

## Commit and PR titles

[Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, lower-case type,
imperative or descriptive summary, no full stop.

| Type | Use | Version bump | Changelog |
|---|---|---|---|
| `feat` | something new a user can see or use | minor | Features |
| `fix` | a bug fixed, or model values changed so predictions change | patch | Fixes |
| `perf` | faster, same results | patch | Performance |
| `calib` | calibration prints, scans, notes and fits that don't change the shipped model | none | Calibration |
| `docs` | README and other docs | none | Docs |
| `refactor`, `test`, `build`, `ci`, `chore` | everything else | none | hidden |

Scopes (optional): `fdm`, `resin`, `ui`, `io` (import, export, presets), `calib`, `deps`.

Examples:

```
feat(resin): drain holes placed by hand
fix(fdm): PETG bed release temperature from the plate-thickness scans
calib: PLA plate set scanned
ci: cache the calibration pool between runs
```

### Breaking changes

Mark them with `!` after the type (`feat(io)!: …`) or a `BREAKING CHANGE: …` paragraph in the PR description.
For WarpSim a change is breaking (a major version) when:

- an input or output file format, or an import, is dropped;
- saved settings or imported presets stop loading;
- an export changes so that files made with it no longer open the same way.

A recalibration that shifts predictions is a `fix` or `feat`, not a breaking change, but say so in the PR
description so it reaches the release notes.

## Releases

Releases are made by [release-please](https://github.com/googleapis/release-please)
(`.github/workflows/release.yml`):

1. Every merge to `main` updates an open PR titled `chore(main): release X.Y.Z`, with the version bump in
   `package.json` and the new `CHANGELOG.md` entry, worked out from the merged PR titles.
2. When it's time to release, review that PR (you can edit its changelog text) and merge it.
3. Merging it tags `vX.Y.Z`, publishes the GitHub Release and deploys the site to GitHub Pages.

The site changes only on a release. For an urgent fix, merge the `fix:` PR and then either merge the release PR
or run the **Release** workflow by hand (*Actions > Release > Run workflow*) to deploy `main` as it is.

To force a version, add a `Release-As: X.Y.Z` line at the end of a PR description.

Tags are made only by release-please. Don't push tags by hand with `git push --tags`.

### Release token (maintainer setup)

Pull requests opened with the workflow's built-in token don't trigger CI, so the release PR's required checks
would never run. Store a fine-grained personal access token (this repository only; *Contents* and
*Pull requests*: read and write) as the repository secret `RELEASE_PLEASE_TOKEN`. Without it, close and reopen
the release PR to run its checks.
