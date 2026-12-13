# Public npm packages

The [package workflow](../../.github/workflows/local-mcp.yml) tests the seven
[portable Bluetooth packages](../../packages/shared/ble-core/README.md) and
[local MCP server](../integrations/local-training-mcp.md). Only a push to
`boardsesh/boardsesh` on `main` can publish. PRs and manual runs exercise
the same build without publish permissions.

## Preview a change

Fetch tags and run `vp run release:plan` for a local estimate from committed
subjects. Run `vp run release:pack` to build and smoke-test all eight candidate
archives. It prints a fresh ignored directory containing `plan.json` and the
tarballs. Only entries in `releases` are candidates for publication. The other
versions support consumer tests. Never publish a workspace directory.

The PR preview uses the title and description at the time of the run. On main,
the planner examines each package's changed files since its last release,
using the merged [Conventional Commit title](../../CONTRIBUTING.md#conventional-commits)
for squash, rebase and merge commits. Direct pushes use the commit message.
A later PR rename does not change the release type. If someone edits the
description after merge, the planner uses the commit body for breaking
trailers. Put `!` in the title for breaking changes and keep merged notes intact.

- `feat` bumps minor. `fix`, `perf` and `revert` bump patch. A breaking
  marker bumps major even for MCP before 1.0. Other types do not release.
- The highest applicable bump wins. Tests alone do not release. Package
  sources, manifests and packaged assets count, including the public API
  bundled in MCP. A change to packaging shared by all protocols affects all seven.
- Public dependency ranges use `^`. Breaking changes propagate to packages
  that expose those types. Kilter also exposes Aurora exports. A Kilter fix
  alone publishes only Kilter.
- Tags are `npm/<unscoped-name>/v<version>` for BLE and `mcp-v<version>` for
  MCP. They record released versions independently of workspace manifests.
  Annotated BLE tags and MCP GitHub releases contain developer notes. The
  mobile changelog still reads the PR's Release Notes section.

## First release

1. After the workflow lands on main, confirm the `conventional-pr-title` job
   reports on a PR and on title edits. Add that GitHub Actions check alongside
   `ci-status` in the [main ruleset](https://github.com/boardsesh/boardsesh/settings/rules/23720085).
   Retain all other rules and exemptions. Refresh existing PRs before requiring
   the check so they have a result.
2. An npm owner must confirm write access to `@boardsesh` and check the eight
   package names. Keep the repository variable `NPM_PUBLISH_ENABLED` unset.
   Complete the live MCP consent and phone workout round trip. Download
   `npm-packages` from the successful **push** run on main and verify its
   `plan.json` commit matches the run. Review the contents, including the
   eight tarballs and MCP checksum. Avoid changing package inputs during setup.
3. In a clean directory outside the repo, use the npm owner's authenticated
   CLI to [stage](https://docs.npmjs.com/cli/v11/commands/npm-stage/) each
   tested archive with `npm stage publish ./<archive>.tgz --access public`.
   Approve with 2FA in plan order. Confirm the seven 1.0.0 packages and
   `@boardsesh/mcp@0.2.0` are public on the latest tag. The old MCP GitHub
   prerelease stays at 0.1.0.
4. Set `NPM_PUBLISH_ENABLED=true` in repository Actions variables and rerun
   the same main push. It verifies the existing SHA-512 digests, pushes BLE
   tags atomically and attaches the tested MCP archive, SHA-256 and install
   guide to GitHub. Verify fresh installs of `@boardsesh/kilter-ble-protocol`
   and `@boardsesh/mcp` outside the repository and run `boardsesh-mcp --help`.
5. Configure each package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/)
   for GitHub Actions, owner `boardsesh`, repository `boardsesh`, workflow
   `local-mcp.yml`, no environment, with direct publish enabled. The first
   actual OIDC publish must occur within 48 hours of configuration. Matching
   archives skipped during bootstrap do not count. Configure just before each
   package's next release or recreate expired trust and retry the failed run.
   Verify the npm provenance link points to the expected workflow and SHA.
   No npm write token is needed in GitHub.

## Recovery

Unset `NPM_PUBLISH_ENABLED` to pause new publication while retaining checks.
If a publish or upload fails, retry the failed jobs of the original push
with the flag enabled. The matching registry versions are skipped and missing
draft assets are filled in. Different registry bytes, mismatched release
assets or a conflicting tag stop publication. Investigate the original run
and recover its exact artifacts before processing later changes. Never move
a release tag or replace a published version. Ship a fix as a new version.
