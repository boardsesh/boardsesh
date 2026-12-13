import { describe, it, expect } from 'vitest';
import {
  extractReleaseNotes,
  isNoReleaseNoteBoxChecked,
  categorize,
  buildEntries,
  buildNativeReleases,
  isContentEqual,
  renderChangelogMarkdown,
  type RawPullRequest,
  type RawFingerprintTag,
  type ChangelogData,
  type ChangelogEntry,
  type NativeRelease,
} from '../lib/changelog-transform';

describe('extractReleaseNotes', () => {
  it('keeps developer migration instructions out of What’s New', () => {
    expect(extractReleaseNotes('## Release Notes\nReconnect faster\n\nBREAKING CHANGE: replace the driver')).toEqual({
      title: 'Reconnect faster',
    });
    expect(extractReleaseNotes('## Release Notes\nBREAKING-CHANGE: remove an export')).toBeNull();
  });

  it('returns the first line as title and the rest as body', () => {
    const body = [
      '## Summary',
      'Internal refactor blah blah.',
      '',
      '## Release Notes',
      'Resume sessions where you left off',
      'Reopen mid-climb and your queue is still there.',
      '',
      '## Test plan',
      'Ran it.',
    ].join('\n');
    expect(extractReleaseNotes(body)).toEqual({
      title: 'Resume sessions where you left off',
      body: 'Reopen mid-climb and your queue is still there.',
    });
  });

  it('returns title only when the section is a single line', () => {
    expect(extractReleaseNotes('## Release Notes\nQueue sync is faster')).toEqual({
      title: 'Queue sync is faster',
    });
  });

  it('strips HTML comments and bullet markers', () => {
    const body = [
      '## Release Notes',
      '<!-- describe what the user gets, not what the feature does -->',
      '- Faster board lighting',
      '* Fewer dropped frames',
      '1. Snappier search',
    ].join('\n');
    expect(extractReleaseNotes(body)).toEqual({
      title: 'Faster board lighting',
      body: 'Fewer dropped frames\nSnappier search',
    });
  });

  it('accepts ### and is case-insensitive on the heading', () => {
    expect(extractReleaseNotes('### release notes\nNew thing')).toEqual({ title: 'New thing' });
  });

  it('returns null when the heading is missing', () => {
    expect(extractReleaseNotes('## Summary\nNo release notes here.')).toBeNull();
  });

  it('returns null for an empty section (only a comment)', () => {
    expect(extractReleaseNotes('## Release Notes\n<!-- nothing here -->\n\n## Test plan\nx')).toBeNull();
  });

  it('returns null when the content is exactly "none" (case-insensitive)', () => {
    expect(extractReleaseNotes('## Release Notes\nNone')).toBeNull();
    expect(extractReleaseNotes('## Release Notes\n- none')).toBeNull();
    // Multiple `none` placeholders must not slip through as a junk entry.
    expect(extractReleaseNotes('## Release Notes\n- none\n- none')).toBeNull();
    // A `none` marker with a parenthetical/punctuated explanation is still skip.
    expect(extractReleaseNotes('## Release Notes\n- none (CI / release-plumbing only)')).toBeNull();
    expect(extractReleaseNotes('## Release Notes\nNone — internal refactor')).toBeNull();
    expect(extractReleaseNotes('## Release Notes\nnone.')).toBeNull();
    // But a real sentence starting with the word "none" is kept.
    expect(extractReleaseNotes('## Release Notes\nNone of the old buttons jump anymore')).toEqual({
      title: 'None of the old buttons jump anymore',
    });
  });

  it('drops "none" lines mixed with real notes', () => {
    const body = '## Release Notes\n- none\n- Queue sync is faster';
    expect(extractReleaseNotes(body)).toEqual({ title: 'Queue sync is faster' });
  });

  it('does not treat a heading inside a fenced code block as the section end', () => {
    const body = '## Release Notes\nFixed the export\n```\n# not a heading\n```\n## Test plan\nx';
    expect(extractReleaseNotes(body)?.title).toBe('Fixed the export');
  });

  it('returns null for empty/missing bodies', () => {
    expect(extractReleaseNotes('')).toBeNull();
    expect(extractReleaseNotes(null)).toBeNull();
    expect(extractReleaseNotes(undefined)).toBeNull();
  });

  it.each([
    '## Release Notes\n- [x] No release note needed (internal / technical change)\nInternal observability only',
    '## Release Notes\nInternal observability only\n- [x] No release note needed (internal / technical change)',
    '## Release Notes\n  * [X] NO RELEASE NOTE NEEDED\nInternal observability only',
    '## Summary\n- [x] No release note needed\n## Release Notes\nInternal observability only',
  ])('skips accompanying text when the PR opts out of release notes: %s', (body) => {
    expect(extractReleaseNotes(body)).toBeNull();
  });

  it('strips the unchecked template checkbox while keeping real notes', () => {
    // Checked box, nothing else → no entry.
    expect(
      extractReleaseNotes('## Release Notes\n- [x] No release note needed (internal / technical change)'),
    ).toBeNull();
    // Unchecked box left in the template, but real notes written → notes win.
    expect(
      extractReleaseNotes(
        '## Release Notes\n- [ ] No release note needed (internal / technical change)\n- Resume where you left off',
      ),
    ).toEqual({ title: 'Resume where you left off' });
  });
  it('stops the section at the next heading of any level', () => {
    const body = '## Release Notes\nThe note\n# Another top heading\nNot included';
    expect(extractReleaseNotes(body)).toEqual({ title: 'The note' });
  });

  it('stops the section at the PR footer / horizontal rule (no heading to bound it)', () => {
    // The auto-generated footer right after the notes must not leak in.
    const footered =
      '## Release Notes\n- none\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nhttps://claude.ai/code/session_x';
    expect(extractReleaseNotes(footered)).toBeNull();
    // A real note is kept, but the trailing footer is excluded.
    const withNote = '## Release Notes\nQueue sync is faster\n\n---\n🤖 Generated with [Claude Code](x)';
    expect(extractReleaseNotes(withNote)).toEqual({ title: 'Queue sync is faster' });
  });

  it('drops git trailers left after the notes (PR #3367 regression)', () => {
    // The exact shape that shipped "Co-Authored-By: …" as a What's New card:
    // `none`, then an unbounded trailer + session link. Must produce no entry.
    const trailerAfterNone = [
      '## Release Notes',
      '',
      'none',
      '',
      'Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>',
      '',
      'https://claude.ai/code/session_01M9eAY2yZDGSqossL5UtUQo',
    ].join('\n');
    expect(extractReleaseNotes(trailerAfterNone)).toBeNull();

    // A real note survives; the trailer block after it is stripped.
    const trailerAfterNote = [
      '## Release Notes',
      'Queue sync is faster',
      '',
      'Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>',
      'Signed-off-by: Someone <someone@example.com>',
      'Reviewed-by: Someone Else <else@example.com>',
      'Co-developed-by: A Third <third@example.com>',
      'Change-Id: I8f2a9c4e',
    ].join('\n');
    expect(extractReleaseNotes(trailerAfterNote)).toEqual({ title: 'Queue sync is faster' });
  });

  it('drops bare link-only URL lines (PR #3180 regression)', () => {
    // A session link as the only remaining content must not become a card title.
    expect(extractReleaseNotes('## Release Notes\n\nnone\n\nhttps://claude.ai/code/session_0169kjQT2Bwq')).toBeNull();
    // Bulleted bare links are just as junk.
    expect(extractReleaseNotes('## Release Notes\n- https://claude.ai/code/session_x')).toBeNull();
    // But a URL inside a sentence is real copy and stays.
    expect(extractReleaseNotes('## Release Notes\nShare boards via https://boardsesh.com links')).toEqual({
      title: 'Share boards via https://boardsesh.com links',
    });
  });

  it('keeps prose that merely contains a colon (not a git trailer)', () => {
    expect(extractReleaseNotes('## Release Notes\nFaster search: results in half the time')).toEqual({
      title: 'Faster search: results in half the time',
    });
    expect(extractReleaseNotes('## Release Notes\nNew: reorder the queue by dragging')).toEqual({
      title: 'New: reorder the queue by dragging',
    });
  });

  it('stops the section at the "_Generated by [Claude Code](…)_" footer variant', () => {
    // The claude.ai/code footer without a `---` before it must still be excluded.
    const body =
      '## Release Notes\nQueue sync is faster\n\n_Generated by [Claude Code](https://claude.ai/code/session_x)_\nNot notes';
    expect(extractReleaseNotes(body)).toEqual({ title: 'Queue sync is faster' });
    expect(extractReleaseNotes('## Release Notes\nnone\n\n_Generated by [Claude Code](x)_')).toBeNull();
    // Asterisk-italic footer variant is bounded the same way.
    expect(extractReleaseNotes('## Release Notes\nnone\n\n*Generated by [Claude Code](x)*')).toBeNull();
    // But real prose starting with "Generated by" (no italic delimiter) is kept,
    // including as a bullet (the `- `/`* ` marker has a space, unlike the footer).
    expect(extractReleaseNotes('## Release Notes\nGenerated by popular demand: dark mode')).toEqual({
      title: 'Generated by popular demand: dark mode',
    });
    expect(extractReleaseNotes('## Release Notes\n* Generated share links for playlists')).toEqual({
      title: 'Generated share links for playlists',
    });
  });
});

describe('isNoReleaseNoteBoxChecked', () => {
  it('is true only when the checkbox is ticked', () => {
    expect(
      isNoReleaseNoteBoxChecked('## Release Notes\n- [x] No release note needed (internal / technical change)'),
    ).toBe(true);
    expect(isNoReleaseNoteBoxChecked('- [X] No release note needed')).toBe(true);
    expect(
      isNoReleaseNoteBoxChecked('## Release Notes\n- [ ] No release note needed (internal / technical change)'),
    ).toBe(false);
    expect(isNoReleaseNoteBoxChecked('## Release Notes\n- A real user-facing change')).toBe(false);
    expect(isNoReleaseNoteBoxChecked('')).toBe(false);
    expect(isNoReleaseNoteBoxChecked(null)).toBe(false);
  });
});

describe('categorize', () => {
  it('maps feat→new, fix→fixed, perf/refactor→improved', () => {
    expect(categorize('feat(ble-core)!: replace the driver interface')).toBe('new');
    expect(categorize('feat(mobile): add changelog screen')).toBe('new');
    expect(categorize('fix(queue): stop the drift')).toBe('fixed');
    expect(categorize('perf(web): trim the bundle')).toBe('improved');
    expect(categorize('refactor: tidy the reducer')).toBe('improved');
  });

  it('defaults to improved for other types and non-conventional titles', () => {
    expect(categorize('chore(deps): bump expo')).toBe('improved');
    expect(categorize('docs: update readme')).toBe('improved');
    expect(categorize('Just a plain title')).toBe('improved');
  });
});

describe('buildEntries', () => {
  const base: RawPullRequest = {
    number: 1,
    title: 'feat(mobile): something',
    body: '## Release Notes\nA new thing',
    mergedAt: '2026-06-10T10:00:00Z',
    url: 'https://github.com/boardsesh/boardsesh/pull/1',
    labels: [],
  };

  it('keeps PRs with release notes and maps them to entries', () => {
    const [entry] = buildEntries([base]);
    expect(entry).toEqual({
      prNumber: 1,
      category: 'new',
      title: 'A new thing',
      mergedAt: '2026-06-10T10:00:00Z',
      prUrl: 'https://github.com/boardsesh/boardsesh/pull/1',
    });
  });

  it('drops PRs without a release notes section', () => {
    expect(buildEntries([{ ...base, body: '## Summary\nno notes' }])).toEqual([]);
  });

  it('drops PRs carrying the skip-changelog label', () => {
    expect(buildEntries([{ ...base, labels: ['skip-changelog'] }])).toEqual([]);
  });

  it('drops checked opt-outs with explanations while retaining unchecked real notes', () => {
    const skipped = {
      ...base,
      number: 4676,
      body: '## Release Notes\n- [x] No release note needed\nInternal observability only',
    };
    const visible = {
      ...base,
      body: '## Release Notes\n- [ ] No release note needed\nA new thing',
    };

    expect(buildEntries([skipped, visible])).toEqual(buildEntries([base]));
  });

  it('drops PRs that are not merged (no mergedAt)', () => {
    expect(buildEntries([{ ...base, mergedAt: null }])).toEqual([]);
  });

  it('dedupes by prNumber (first occurrence wins)', () => {
    const dupe = { ...base, title: 'fix(mobile): later', body: '## Release Notes\nlater copy' };
    const result = buildEntries([base, dupe]);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('A new thing');
  });

  it('sorts newest-first by mergedAt', () => {
    const older: RawPullRequest = {
      ...base,
      number: 2,
      mergedAt: '2026-06-05T10:00:00Z',
      body: '## Release Notes\nOlder',
    };
    const newer: RawPullRequest = {
      ...base,
      number: 3,
      mergedAt: '2026-06-12T10:00:00Z',
      body: '## Release Notes\nNewer',
    };
    expect(buildEntries([older, newer]).map((entry) => entry.prNumber)).toEqual([3, 2]);
  });
});

describe('buildNativeReleases', () => {
  const tag = (over: Partial<RawFingerprintTag>): RawFingerprintTag => ({
    platform: 'ios',
    hash: 'abc123',
    sha: 'sha-1',
    date: '2026-06-19T12:00:00Z',
    ...over,
  });

  it('collapses iOS + Android tags on the same commit into one marker', () => {
    const releases = buildNativeReleases([
      tag({ platform: 'ios', hash: 'iosfp', sha: 'sha-1' }),
      tag({ platform: 'android', hash: 'androidfp', sha: 'sha-1' }),
    ]);
    expect(releases).toHaveLength(1);
    expect(releases[0]).toEqual({
      kind: 'native-release',
      date: '2026-06-19T12:00:00Z',
      sha: 'sha-1',
      platforms: ['android', 'ios'], // sorted, stable
      fingerprints: { ios: 'iosfp', android: 'androidfp' },
    });
  });

  it('keeps tags on different commits as separate markers, newest-first', () => {
    const releases = buildNativeReleases([
      tag({ sha: 'older', date: '2026-06-10T00:00:00Z' }),
      tag({ sha: 'newer', date: '2026-06-18T00:00:00Z' }),
    ]);
    expect(releases.map((release) => release.sha)).toEqual(['newer', 'older']);
  });

  it('takes the first hash per platform for a commit', () => {
    const releases = buildNativeReleases([
      tag({ platform: 'ios', hash: 'first', sha: 'sha-1' }),
      tag({ platform: 'ios', hash: 'second', sha: 'sha-1' }),
    ]);
    expect(releases[0].platforms).toEqual(['ios']);
    expect(releases[0].fingerprints).toEqual({ ios: 'first' });
  });

  it('returns [] for no tags', () => {
    expect(buildNativeReleases([])).toEqual([]);
  });
});

describe('isContentEqual', () => {
  const entries = [
    {
      prNumber: 1,
      category: 'new' as const,
      title: 'A',
      mergedAt: '2026-06-10T10:00:00Z',
      prUrl: 'u',
    },
  ];
  const nativeReleases: NativeRelease[] = [
    { kind: 'native-release', date: '2026-06-10T10:00:00Z', sha: 's', platforms: ['ios'], fingerprints: { ios: 'fp' } },
  ];

  it('is true when only generatedAt differs', () => {
    const first: ChangelogData = { generatedAt: '2026-06-10T00:00:00Z', entries, nativeReleases };
    const second: ChangelogData = { generatedAt: '2026-06-19T00:00:00Z', entries, nativeReleases };
    expect(isContentEqual(first, second)).toBe(true);
  });

  it('is false when entries differ', () => {
    const first: ChangelogData = { generatedAt: 'x', entries, nativeReleases };
    const second: ChangelogData = { generatedAt: 'x', entries: [], nativeReleases };
    expect(isContentEqual(first, second)).toBe(false);
  });

  it('is false when native releases differ', () => {
    const first: ChangelogData = { generatedAt: 'x', entries, nativeReleases };
    const second: ChangelogData = { generatedAt: 'x', entries, nativeReleases: [] };
    expect(isContentEqual(first, second)).toBe(false);
  });
});

describe('renderChangelogMarkdown', () => {
  const entry = (over: Partial<ChangelogEntry> & { prNumber: number }): ChangelogEntry => ({
    category: 'new',
    title: `Title ${over.prNumber}`,
    mergedAt: '2026-06-19T12:00:00Z',
    prUrl: `https://github.com/boardsesh/boardsesh/pull/${over.prNumber}`,
    ...over,
  });

  it('returns the preamble only when there are no entries', () => {
    const md = renderChangelogMarkdown([]);
    expect(md.startsWith('# Changelog')).toBe(true);
    expect(md).not.toContain('## 20'); // no dated section
  });

  it('groups by date then New/Improved/Fixed, newest date first, with PR links', () => {
    const md = renderChangelogMarkdown([
      entry({ prNumber: 10, category: 'new', title: 'Newer day feature', mergedAt: '2026-06-19T10:00:00Z' }),
      entry({ prNumber: 9, category: 'fixed', title: 'Older day fix', mergedAt: '2026-06-12T10:00:00Z' }),
      entry({ prNumber: 8, category: 'improved', title: 'Older day tweak', mergedAt: '2026-06-12T09:00:00Z' }),
    ]);
    // Newest date section comes first.
    expect(md.indexOf('## 2026-06-19')).toBeLessThan(md.indexOf('## 2026-06-12'));
    // Category subsections + PR-linked bullet.
    expect(md).toContain('### New\n\n- Newer day feature ([#10](https://github.com/boardsesh/boardsesh/pull/10))');
    // Fixed order: Improved before Fixed within the 2026-06-12 section.
    const day = md.slice(md.indexOf('## 2026-06-12'));
    expect(day.indexOf('### Improved')).toBeLessThan(day.indexOf('### Fixed'));
  });

  it('omits empty category subsections', () => {
    const md = renderChangelogMarkdown([entry({ prNumber: 1, category: 'fixed', title: 'Only a fix' })]);
    expect(md).toContain('### Fixed');
    expect(md).not.toContain('### New');
    expect(md).not.toContain('### Improved');
  });

  it('renders an optional body as an indented continuation line', () => {
    const md = renderChangelogMarkdown([entry({ prNumber: 2, title: 'Has body', body: 'More detail here.' })]);
    expect(md).toContain('- Has body ([#2](https://github.com/boardsesh/boardsesh/pull/2))\n  More detail here.');
  });

  it('is deterministic (same entries → byte-identical output)', () => {
    const entries = [entry({ prNumber: 3 }), entry({ prNumber: 4, category: 'fixed' })];
    expect(renderChangelogMarkdown(entries)).toBe(renderChangelogMarkdown(entries));
  });

  const nativeRelease = (over: Partial<NativeRelease>): NativeRelease => ({
    kind: 'native-release',
    date: '2026-06-19T12:00:00Z',
    sha: 'sha-1',
    platforms: ['ios', 'android'],
    fingerprints: {},
    ...over,
  });

  it('leads a day with an App update note labelled by the platforms present', () => {
    const md = renderChangelogMarkdown(
      [entry({ prNumber: 11, category: 'new', title: 'Day feature', mergedAt: '2026-06-19T10:00:00Z' })],
      [nativeRelease({ platforms: ['ios', 'android'] })],
    );
    expect(md).toContain('### App update\n\nA new version shipped to the App Store and Play Store.');
    // The App update note precedes the New subsection within the same date.
    const day = md.slice(md.indexOf('## 2026-06-19'));
    expect(day.indexOf('### App update')).toBeLessThan(day.indexOf('### New'));
  });

  it('labels a single-platform release with just that store', () => {
    const iosOnly = renderChangelogMarkdown([], [nativeRelease({ platforms: ['ios'] })]);
    expect(iosOnly).toContain('A new version shipped to the App Store.');
    const androidOnly = renderChangelogMarkdown([], [nativeRelease({ platforms: ['android'] })]);
    expect(androidOnly).toContain('A new version shipped to the Play Store.');
  });

  it('renders a native-only date as its own section', () => {
    const md = renderChangelogMarkdown([], [nativeRelease({ date: '2026-06-15T00:00:00Z' })]);
    expect(md).toContain('## 2026-06-15');
    expect(md).toContain('### App update');
    expect(md).not.toContain('### New');
  });
});
