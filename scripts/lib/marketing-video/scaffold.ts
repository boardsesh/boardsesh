import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { validateVideoId } from './project';

export function createProject(directory: string, id: string): void {
  const dir = resolve(directory);
  if (basename(dir) !== validateVideoId(id)) {
    throw new Error('Video ID must match the project folder');
  }
  mkdirSync(dirname(dir), { recursive: true });
  // Fail if a project already exists, even if two authors scaffold concurrently.
  mkdirSync(dir);
  mkdirSync(join(dir, 'scenes'));
  writeFileSync(join(dir, 'assets.json'), '{}\n');
  writeFileSync(join(dir, 'caption.md'), 'Which climb is next on your list?\n');
  writeFileSync(
    join(dir, 'video.toml'),
    `id = "${id}"
format = "reel"
# music = "soundtrack.mp3"

[[scenes]]
type = "title"
text = "Pick your next project"
subtitle = "Save it for your next session."
duration = 3

# Import the clip with video:add before enabling this scene.
# [[scenes]]
# type = "clip"
# asset = "climbing.mov"
# duration = 4

# [[scenes]]
# type = "app"
# story = "year-recap-player--top-board"
# duration = 5

[[scenes]]
type = "custom"
file = "scenes/outro.js"
duration = 2

# Uncomment to post on merge after reviewing caption.md.
# [publish.instagram]
# post_id = "${id}"
# caption = "caption.md"
# share_to_feed = true
`,
  );
  writeFileSync(
    join(dir, 'scenes/outro.js'),
    `// Draw one frame at a time. progress runs from 0 to 1.
window.drawFrame = ({ ctx, width, height, progress, colors }) => {
  const reveal = 1 - (1 - Math.min(progress * 3, 1)) ** 4;
  const size = Math.min(width, height);
  ctx.fillStyle = colors.primaryFill;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(width / 2, height * 0.45);
  ctx.fillStyle = colors.onPrimary;
  ctx.font = '800 ' + size * 0.15 + 'px "Inter Tight"';
  ctx.textAlign = 'center';
  ctx.fillText('Boardsesh', 0, size * 0.1 * (1 - reveal));
  ctx.fillStyle = colors.accent;
  ctx.fillRect(-size * 0.18 * reveal, size * 0.06, size * 0.36 * reveal, size * 0.012);
};
`,
  );
}
