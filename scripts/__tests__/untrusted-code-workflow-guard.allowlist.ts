// The checkouts untrusted-code-workflow-guard.test.ts lets through, each with its reason.

/**
 * `<workflow file> <checkout ref>` → why executing that checkout cannot run
 * unreviewed code in a default-branch run. Every entry must still match a
 * checkout; stale ones fail.
 */
export const ALLOWED: Record<string, string> = {
  'expo-web-preview.yml ${{ needs.inspect.outputs.head_repository }} ${{ needs.inspect.outputs.head_sha }}':
    'The inspect job runs only on ci-sandbox/web-preview refs and validates an exact trusted deployment request against the live PR head. Only its approved repository and SHA reach this secret-free, read-only build job; the trusted publisher independently revalidates the request.',
  'mobile-ota-preview.yml ${{ needs.gate.outputs.head_sha }}':
    'The gate emits action=publish only on a pull_request run (PR-scoped) or on its own ci-sandbox/ota-preview branch; a default-branch dispatch becomes action=handoff. The gate tests execute it.',
  "mobile-ota-preview.yml ${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && needs.gate.outputs.head_sha || github.workflow_sha }}":
    'Same-repo pull_request runs use their pinned PR head. A manual dispatch requires repository write access and pins its selected workflow commit; default-branch dispatches hand off before this publish job, and sandbox runs retain that trusted workflow SHA.',
  'db-migration-renumber.yml ${{ needs.gate.outputs.branch }}':
    'The gate sets run=true only on its own ci-sandbox/db-renumber branch, and the job holds no secret; a default-branch dispatch sets handoff=true instead. The gate tests execute it.',
  'mobile-e2e-gate.yml ${{ needs.resolve.outputs.sha }}':
    'On main or release/*, resolve refuses a commit that is not an ancestor of the run commit.',
  'mobile-e2e-gate.yml ${{ needs.resolve.outputs.sha || github.sha }}':
    'On main or release/*, resolve refuses a commit that is not an ancestor of the run commit; the fallback is the run commit.',
  'e2e-tests.yml ${{ inputs.ref }}':
    'Only mobile-e2e-gate.yml passes a ref, after its resolve job checked it; a dispatch leaves it empty (the run ref).',
  'mobile-ota-boot-check.yml ${{ needs.resolve.outputs.commit }}':
    'Protected dispatches require ancestry. Stable passes a staged main commit. Release OTA passes a verified, merged release PR.',
  'mobile-release-ota.yml ${{ needs.target.outputs.commit }}':
    'Trusted main validates the merged PR, source tree, branch protection and exact CI before the read-only export. No unmerged checkout.',
  'mobile-screenshots-ios.yml ${{ needs.setup.outputs.source_sha }}':
    'An exact immutable uploaded-build receipt binds the source to a trusted main native workflow and main ancestry; a dispatch uses its own run commit.',
  'mobile-screenshots-android.yml ${{ needs.gate.outputs.source_sha }}':
    'An exact immutable uploaded-build receipt binds the source to a trusted main native workflow and main ancestry; a dispatch uses its own run commit.',
  'duo-startup-diagnostics.yml ${{ needs.validate-source.outputs.source-sha }}':
    'Runs only on a dispatch from main; validate-source refuses anything but a full 40-character commit that is an ancestor of origin/main.',
  'mobile-screenshot-cache-recovery.yml ${{ needs.validate-source.outputs.source-sha }}':
    'Runs only on a dispatch from main; validate-source refuses anything but a full 40-character commit that is an ancestor of origin/main.',
  'mobile-store-videos-pipeline.yml ${{ inputs.source_sha }}':
    'Its one caller, mobile-store-videos.yml, passes the source_sha that scripts/store-videos-gate.ts (checked out at github.sha) prints: the main head, or a pinned main ancestor on the same marketing version (sourceStillOnMain).',
  'mobile-store-draft.yml ${{ steps.ref.outputs.sha }}':
    'An immutable uploaded-build source verified in main history, or an explicit release_sha proven to be in main history.',
  'mobile-store-draft.yml ${{ steps.candidate.outputs.ios_build_sha }}':
    'The commit behind a build-ios-* tag, which only the release App may create (tag ruleset).',
  'mobile-store-draft.yml ${{ steps.candidate.outputs.android_build_sha }}':
    'The commit behind a build-android-* tag, which only the release App may create (tag ruleset).',
  'ios-testflight-rn.yml ${{ steps.source.outputs.source_sha }}':
    'Trusted current-main release tooling validates stamped source ancestry and version-only provenance before a source checkout; a forced dispatch is the trusted run commit.',
  'ios-testflight-rn.yml ${{ needs.gate.outputs.source_sha }}':
    'The main-only gate validated the native stamp and source ancestry using trusted control tooling before providing this binary source.',
  'android-apk-rn.yml ${{ steps.source.outputs.source_sha }}':
    'Trusted current-main release tooling validates stamped source ancestry and version-only provenance before a source checkout; a forced dispatch is the trusted run commit.',
  'android-apk-rn.yml ${{ needs.gate.outputs.source_sha }}':
    'The main-only gate validated the native stamp and source ancestry using trusted control tooling before providing this binary source.',
  'mobile-store-draft.yml::ios::Take listing text from the selected binary source':
    'Copies only fastlane/metadata text from the exact uploaded source already verified in main history; trusted current workflow tooling remains in place.',
  'mobile-store-draft.yml::android::Take listing text from the selected binary source':
    'Copies only fastlane/metadata text from the exact uploaded source already verified in main history; trusted current workflow tooling remains in place.',
  'public-page-startup.yml ${{ env.CANDIDATE_SHA }}':
    "A dispatch on the default branch fails its first step unless GitHub's compare API shows the SHA is in the run commit's history. A pull_request run is PR-scoped, a dispatch from another branch writes only to that branch's cache scope, and the job holds no secret (contents: read).",
  'public-page-startup.yml ${{ env.BASELINE_SHA }}':
    "A dispatch on the default branch fails its first step unless GitHub's compare API shows the SHA is in the run commit's history. A pull_request run is PR-scoped, a dispatch from another branch writes only to that branch's cache scope, and the job holds no secret (contents: read).",
  'postgres-image-publisher.yml ${{ inputs.expected_main_sha }}':
    'validate-main fails unless expected_main_sha equals github.sha and the live main head.',
  'deploy-hosted-beta.yml ${{ needs.changes.outputs.commit }}':
    'The changes job, checked out at github.sha on main, fails unless the commit is in the history of main (scripts/video-deploy-changes.ts). It is the one a successful Production Deploy shipped, or the run commit.',
  // Run steps whose git checkout arguments come from a variable (`file::job::step`).
  'mobile-ota-backport.yml::backport::Locate the release anchor and prepare the hotfix tree':
    'Checks out the approved release anchor or an exact source_sha already on main and descended from that anchor. The baseline and patched tree must match the approved full native runtime; only fix_commits already on main can be applied (mobile-ota-backport-fix-commits.test.ts).',
  'mobile-ota-check.yml::ota-check::Prepare the baseline and merge trees':
    'Runs on branch pushes and same-repository PRs. Compares the selected base commit with its merge of the already-checked-out head.',
  'mobile-store-submit.yml::submit-ios::Take the listing text from the selected release commit':
    'Copies only fastlane/metadata text from the release merge commit on main; nothing from it is executed.',
  'ota-image-bump.yml::bump::Open or update the bump PRs':
    'Creates the bump branch from origin/main; the variable is the new branch name, not the source.',
  'production-deploy.yml::push-promoted-changelog::Push promoted changelog to main':
    'Detached worktree of origin/main; the variable is the RUNNER_TEMP path.',
};
