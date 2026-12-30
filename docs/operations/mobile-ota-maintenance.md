# Ship an OTA to an earlier store release

Keep developing on `main`. When someone requests a fix for a named store version, open a PR against `release/ios/X.Y.Z` or `release/android/X.Y.Z`. **Merging the PR starts a production OTA for that platform.** No native build, store submission or additional release click is involved.

| Request | Agent action |
| --- | --- |
| Backport the queue fix to Android 2.9.0 | Prepare a draft against `release/android/2.9.0`, report affected builds and leave it open for review. |
| Ship the fix to iOS 2.9.0 | Verify eligibility, prepare and review the PR, merge when authorized and green, then verify the live update. |
| Ship to both | Handle each platform separately. Report both outcomes, including any hold. |

A release-specific fix can go straight to its maintenance PR. For a shared fix, land it on `main` first and backport only when requested. A label or a merge on `main` never requests a backport.

## 1. Check who will get the update

Run [Mobile Release OTA](https://github.com/boardsesh/boardsesh/blob/main/.github/workflows/mobile-release-ota.yml) on `main`. Use `plan` first. Change the platform and version for the request.

```bash
platform=android
version=2.9.0
base="release/$platform/$version"
gh workflow run mobile-release-ota.yml --ref main -f mode=plan -f platform="$platform" -f version="$version"
```

Read the workflow summary. Match the protected release tag, exact upload, signing certificate and full native fingerprint. The summary lists other uploads sharing this fingerprint. Report them before merging.

- A production-channel device with the same platform and fingerprint can receive the same update, including a tester build. A version number cannot isolate those users. If isolation is required, stop.
- If `main` still serves this runtime, use normal main delivery. For example, iOS 2.9.0 build 4 and 2.9.1 build 2 share a fingerprint. The Android builds 2002144 and 2002189 have distinct fingerprints.
- Require independent store approval for the target. An upload to a tester track is insufficient. Use `-f build_number=…` to disambiguate verified uploads. Seven historical Android anchors were inferred from Apple approval and require separate Play production evidence before they can be used.
- The source must match the current production manifest. An explicit empty manifest permits the embedded store source. For an older main publication, the workflow verifies the archived bundle, assets and configuration. If discovery is ambiguous, pass `-f source_run_id=…` with the original deployment or direct production run. A main deployment that failed only outside its mobile jobs, such as on the web deploy, is accepted: its stage, promote and `verify-mobile-ota` jobs must all have passed. The archive must still match the live update. Do not re-run that deployment before planning: only the latest attempt is read, so a re-run can hide the proof. For delayed stable promotion use the candidate's `sourceRunId`. If the only archive expired or a manual backport cannot be reconstructed, stop and recover its source evidence.

## 2. Get the protected branch

For a new target, run `create` with the same inputs. Wait for success before fetching. Creation does not publish. For an existing target, use the verified branch as it stands.

```bash
gh workflow run mobile-release-ota.yml --ref main -f mode=create -f platform="$platform" -f version="$version"
```

The repository App creates the branch and protected baseline together. Its first commit adds the release PR workflow, restricts the historical preview’s PR trigger to cleanup and prepends maintenance instructions to the existing agent guides. The [same active rulesets as main](https://github.com/boardsesh/boardsesh/blob/main/docs/qa/ci-required-checks.md) cover both branch families. Never push to, reset or delete those branches or their tags.

```bash
git fetch origin --tags
git worktree add -b "fix/$platform-$version-queue" "../queue-$platform-$version" "origin/$base"
cd "../queue-$platform-$version"
```

If another version advanced the same platform and fingerprint, the plan reports the latest live commit. Merge that exact commit into the topic, preserving the target branch's workflow files, agent guidance and runbook. Resolve app conflicts, retain earlier fixes and repeat validation. Do not merge newer native code from `main`.

## 3. Prepare and review the PR

1. Cherry-pick the requested main fix with `git cherry-pick -x <sha>`, or implement the release-only patch. Keep changes to OTA-safe app code and assets. New dependencies, native modules, backend changes, release automation and native configuration belong on `main`.
2. Follow the repository's validation, commit and independent review rules. Set `BASE_BRANCH="$base"` for the commit checks. Resolve conflicts against `origin/$base`. Push only your topic.
3. Open a fresh same-repository draft with `gh pr create --draft --base "$base"`. Include the affected builds, source and earlier fixes, test plan, risk and release notes. Avoid retargeting an existing preview.
4. Confirm `ci-status` and `release-ota-check` succeeded on this PR head. The latter checks protection, ancestry, the deployed schema, fingerprint and export. Use `pr-<number>` for compatible-device QA only after the **preview** job succeeds on this exact revision. A failed revision can leave an older preview visible. Closing the PR schedules cleanup.
5. Wait for the previous publication on this runtime to finish. Resolve review feedback and verify the head again. Leave a backport request open. With explicit authorization to ship and existing merge permission, merge the checked head using `gh pr merge <number> --match-head-commit <sha> --merge`. Marco may also merge it himself.

## 4. Verify production

Find **Route release PR** and then **publish** in [Mobile Release OTA runs](https://github.com/boardsesh/boardsesh/actions/workflows/mobile-release-ota.yml). A successful route only confirms dispatch. The main workflow rechecks the merged PR, reviewed tree and exact checks. It exports the merge without production credentials, stages those bytes on `pr-release-ios` or `pr-release-android` and boots that update on the selected platform. The boot test uses the release source on a simulator or emulator.

Under the production lock, it checks current main, the deployed schema, the live control and the trusted unlock result. A maintenance request cannot revert an active rollout. Wait for the rollout owner to resolve it. Only the current branch tip can upload. The publisher checks Sentry acceptance, the device manifest and assets, then writes a protected annotated receipt. Report the PR, workflow URL, merge SHA, runtime, update ID and bundle hash from the successful run.

The protected `release/ota-base-<platform>-v<version>` tag identifies the seed. Each `release/ota-<platform>-<full fingerprint>-<sequence>` receipt records the source and ordered fixes across versions, including the last verified merge. The tags outlive workflow artifacts.

## 5. Recover an interrupted publication

Use the exact merged PR and SHA for a fresh run on main. This is also the recovery path if a merge event never dispatched. It cannot authorize an unmerged PR, a direct push or an unchecked revision.

```bash
gh workflow run mobile-release-ota.yml --ref main -f mode=publish \
  -f platform="$platform" -f version="$version" -f pr="$pr" -f merge_sha="$merge_sha"
```

An already recorded live merge exits without another upload. If upload succeeded before recording, the workflow must reproduce and verify the live bytes before repairing the receipt, even if another merge has landed. A newer live receipt supersedes an earlier merge. Never overwrite unexplained production changes or substitute a different fingerprint. The [manual backport runbook](https://github.com/boardsesh/boardsesh/blob/main/docs/operations/mobile-ota-updates.md#backport-runbook) remains available for recovery from verified main sources that contain every prior fix.
