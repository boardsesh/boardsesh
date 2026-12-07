import { describe, expect, it } from 'vitest';
import { RULES as REAL_RULES, checkPatchesApplied } from '../mobile-patches-check';

describe('the shipped Android reentrant gesture-cancellation guard', () => {
  const gestureRule = REAL_RULES.find((rule) => rule.package === 'react-native-gesture-handler')!;
  const guard = `if (state == STATE_END || state == STATE_CANCELLED || state == STATE_FAILED) {
        return
      }`;
  const source = `
      cancelPointers()

      // Boardsesh #8427
      ${guard}
    }
    val oldState = state
`;

  function checkSource(installedSource: string) {
    return checkPatchesApplied([gestureRule], {
      patchedDependencies: { [gestureRule.patchedKey]: `patches/${gestureRule.patchedKey}.patch` },
      readInstalledVersion: () => '3.3.0',
      readInstalledFile: () => installedSource,
    });
  }

  it('keeps the nested terminal transition before the outer transition resumes', () => {
    expect(checkSource(source).errors).toEqual([]);
  });

  it.each(['STATE_END', 'STATE_CANCELLED', 'STATE_FAILED'])(
    'rejects losing protection for the nested %s outcome',
    (terminalState) => {
      expect(checkSource(source.replace(`state == ${terminalState}`, 'false')).errors).not.toEqual([]);
    },
  );

  it('rejects a marker without the return guard', () => {
    expect(checkSource(source.replace(guard, '')).errors).not.toEqual([]);
  });

  it('rejects checking terminal state before synchronous pointer cancellation', () => {
    const unsafeSource = `private fun cancelPointers() {}\n${source}`
      .replace(guard, '')
      .replace('      cancelPointers()', `${guard}\n      cancelPointers()`);
    expect(checkSource(unsafeSource).errors).toContainEqual(expect.stringContaining('must appear before'));
  });

  it('rejects running the guard only after overwriting the state', () => {
    const unsafeSource = source.replace(guard, '').replace('val oldState = state', `val oldState = state\n${guard}`);
    expect(checkSource(unsafeSource).errors).toContainEqual(expect.stringContaining('must appear before'));
  });
});
