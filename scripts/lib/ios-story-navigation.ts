const OPEN_PROMPT = '.*Open in.*Boardsesh.*';
type Orientation = 'PORTRAIT' | 'LANDSCAPE_LEFT' | 'LANDSCAPE_RIGHT';

export function orientedStoryUrl(url: string, orientation: Orientation) {
  return `${url}&captureOrientation=${orientation === 'PORTRAIT' ? 'portrait' : 'landscape'}`;
}

/** iPad landscape accessibility bounds can remain rotated for system alerts. */
export function iosStoryNavigationFlow(appId: string, url: string, orientation: Orientation): string {
  return [
    `appId: ${appId}`,
    '---',
    '- setOrientation: PORTRAIT',
    `- openLink: ${orientedStoryUrl(url, orientation)}`,
    '- tapOn:',
    '    text: "^Open$"',
    '    optional: true',
    '- repeat:',
    '    times: 3',
    '    while:',
    `      visible: ${JSON.stringify(OPEN_PROMPT)}`,
    '    commands:',
    '      - tapOn: "^Open$"',
    '- assertNotVisible:',
    `    text: ${JSON.stringify(OPEN_PROMPT)}`,
    `- setOrientation: ${orientation}`,
    '- waitForAnimationToEnd:',
    '    timeout: 10000',
    '',
  ].join('\n');
}
