import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  catalogClimbUuid,
  HOLDSETUP_TO_LAYOUT,
  legacyCatalogClimbUuid,
  moonBoardGradeToDifficultyId,
  terminalCanonicalUuid,
} from '../src/moonboard/identity.js';
import {
  catalogClimbUuid as catalogueUuid,
  HOLDSETUP_TO_LAYOUT as catalogueLayouts,
  legacyCatalogClimbUuid as catalogueLegacyUuid,
  terminalCanonicalUuid as catalogueCanonical,
} from '../src/moonboard-catalog/catalog-helpers.js';
import {
  MOONBOARD_GRADE_TO_DIFFICULTY,
  moonBoardGradeToDifficultyId as catalogueGrade,
} from '../src/moonboard-catalog/moonboard-helpers.js';

void test('worker identity stays compatible with the established MoonBoard catalogue importer', () => {
  assert.deepEqual(HOLDSETUP_TO_LAYOUT, catalogueLayouts);
  for (const id of [1, 42, 123456, Number.MAX_SAFE_INTEGER]) {
    assert.equal(catalogClimbUuid({ id }), catalogueUuid({ id }));
    for (const angle of [25, 40]) {
      assert.equal(legacyCatalogClimbUuid({ id, angle }), catalogueLegacyUuid({ id, angle }));
    }
  }
  const aliases = new Map([
    ['one', 'two'],
    ['two', 'three'],
    ['three', 'three'],
    ['cycle-one', 'cycle-two'],
    ['cycle-two', 'cycle-one'],
  ]);
  for (const alias of ['one', 'two', 'three', 'unknown', 'cycle-one', 'cycle-two']) {
    assert.equal(terminalCanonicalUuid(alias, aliases), catalogueCanonical(alias, aliases));
  }
  for (const grade of [...Object.keys(MOONBOARD_GRADE_TO_DIFFICULTY), '6a', ' 7b+ ', 'unknown', 'V4']) {
    assert.equal(moonBoardGradeToDifficultyId(grade), catalogueGrade(grade));
  }
});
