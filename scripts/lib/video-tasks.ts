export const videoTasks = {
  // Hosted beta video on this machine: Worker, storage, queue and FFmpeg encoder
  // (runbook: docs/operations/hosted-beta.md).
  'dev:video': {
    command: 'tsx scripts/dev-video.ts',
    cache: false,
  },
  // Picture quality (VMAF), bit rate, encode time and cost of the hosted video
  // profile, on a folder of local clips: `vp run video:bench -- <folder>`
  // (docs/operations/hosted-beta.md, "Picture quality and cost").
  'video:bench': {
    command: 'python3 -B infra/video/encoder/bench.py',
    cache: false,
  },
  // Homepage showcase video. `video:record` drives the simulators and
  // writes the footage + anchors under .boardsesh/showcase-video/work
  // (runbook: docs/marketing/showcase-video.md); `video:render` renders
  // marketing/showcase-video/ frame by frame in Chromium and encodes
  // its targets: homepage + social by default, `--target all` for the store
  // and ad cuts (see its --help). `video` runs both.
  'video:record': {
    command: 'tsx scripts/showcase-video-record.ts',
    cache: false,
  },
  'video:tutorial': {
    command: 'tsx scripts/instructional-video.ts',
    cache: false,
  },
  'video:tutorial:publish': {
    command: 'tsx scripts/instructional-video-publish.ts',
    cache: false,
  },
  'video:render': {
    command: 'tsx packages/web/scripts/render-showcase-video.ts',
    cache: false,
  },
  video: {
    command: 'vp run video:record && vp run video:render',
    cache: false,
  },
  'video:new': {
    command: 'tsx scripts/marketing-video.ts new',
    cache: false,
  },
  'video:add': {
    command: 'tsx scripts/marketing-video.ts add',
    cache: false,
  },
  'video:preview': {
    command: 'tsx scripts/marketing-video.ts preview',
    cache: false,
  },
};
