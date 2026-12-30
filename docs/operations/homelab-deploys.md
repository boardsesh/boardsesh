# Homelab worker releases

`background-worker-image.yml` builds `ghcr.io/boardsesh/boardsesh-worker`
when a worker input changes. Keep its pull request and main push path filters
in sync. Pull requests only build. A main push publishes the image and
attests its immutable digest. Manual builds stay available for diagnostics.

The worker image installs the backend dependency tree from a separate
`fetch` stage. Keep the pnpm store and its verification metadata in the
registry build cache (`mode=max`). A new builder needs both to repeat the
offline install after a workspace manifest changes. If the worker inherits
the fetch stage, each host downloads the entire workspace dependency layer
even if a later layer removes the extra files. Before publishing, the build
imports the worker configuration as the runtime user with no network or
store mount.

## Automatic rollout

An independent verifier watches completed main push builds. It checks the
source repository, workflow, run attempt, commit ordering, image digest and
provenance. Gitea polls for verified releases, applies them to the worker
and batch hosts and checks all running roles. An old rerun or manual build
cannot authorize an automatic rollback.

This workflow needs no access to the private deployment repository. Keep
the previous dispatch credential revoked after migrating both workflows.
Pausing releases or recovering a failed deployment is an owner operation
in Gitea. Preserve the prior verified digest and reconcile the running hosts
before resuming. Reverting a broken change on main creates a new release.

## OTA server deployment

The [OTA publishing gate](ota-homelab.md) follows the committed hosting
provider. Railway remains active. Homelab publication requires an exact
signed receipt for the corresponding OTA server release.
