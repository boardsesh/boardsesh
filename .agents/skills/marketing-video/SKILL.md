---
name: marketing-video
description: Create or revise a Boardsesh marketing video or Instagram Reel, import footage, preview the cut and prepare its pull request. Use for marketing videos, not App Store submissions or support screenshots.
---

# Create a Boardsesh marketing video

Read [the video guide](../../../docs/marketing/video-workflow.md) before editing. Run from the repository root. Use the project ID the author supplies or choose a short lowercase slug. Inspect an existing project before scaffolding.

1. For a new cut run `vp run video:new -- <id>`. Edit `marketing/videos/<id>/video.toml`. Keep titles short, use real footage or code-driven graphics, and run custom scenes only from files you have reviewed.
2. For authorized imports run `vp run video:add -- <id> <path> [name]`. This uploads the original to private R2. Reference the returned name in the recipe. Keep originals, generated videos and credentials out of Git. If access is missing, report which settings are missing without asking for token values in chat.
3. For app scenes use an existing mobile story and its sample data. Default to iOS, request Android only where needed. Verify the story ID and motion. Never pass production user data to a public preview.
4. Run `vp run video:preview -- <id>`. Watch the MP4 in `.boardsesh/marketing-videos/out/`. Check timing, framing, caption readability and audio. Inspect every transition, including the first and last frames of native recordings. Explain any part you could not check.
5. Prepare the draft PR following repository guidance. Confirm the author intends the rendered cut and caption to be public. Inspect the current preview comment and required checks. Report the preview link and what merging will do.

Reel format alone does not authorize posting. Add `[publish.instagram]` only on an explicit request to post on merge. Review the caption and feed setting with the project. Keep the same post ID for edits and retries. Only assign a new ID for a deliberate new post. A failed or uncertain publish needs the original release workflow's recovery path. Never post a second copy to test or repair it.
