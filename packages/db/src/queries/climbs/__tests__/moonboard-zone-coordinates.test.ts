import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { MOONBOARD_LAYOUTS, coordinateToHoldId, getMoonBoardDetails } from '@boardsesh/board-config';
import { svgToGrid } from '@boardsesh/climb-filters';
import { moonBoardZoneCoordinates } from '../moonboard-zone-coordinates';

// The zone box the client sends is in the frame `svgToGrid` produces over the
// edges `getMoonBoardDetails` reports. These tests evaluate the server's SQL
// projection for every cell and compare it with that client projection, so the
// expected numbers come from the shared geometry instead of being restated here
// (boardsesh/boardsesh#4049).

const dialect = new PgDialect();

/**
 * Evaluate one rendered coordinate expression. It only ever contains numbers,
 * `$n` params, `+ - * /`, parentheses, FLOOR and MOD; anything else fails the
 * test. JS `%` matches Postgres MOD for the non-negative hole ids used here.
 */
function evaluateCoordinateSql(expression: SQL): number {
  const { sql: text, params } = dialect.sqlToQuery(expression);
  const tokens = text.match(/\$\d+|\d+(?:\.\d+)?|FLOOR|MOD|[-+*/(),]|\S+/g) ?? [];
  let position = 0;
  const next = () => tokens[position++];
  const expect = (token: string) => assert.equal(next(), token);

  const primary = (): number => {
    const token = next();
    if (token === '(') {
      const inner = sum();
      expect(')');
      return inner;
    }
    if (token === 'FLOOR' || token === 'MOD') {
      expect('(');
      const first = sum();
      if (token === 'FLOOR') {
        expect(')');
        return Math.floor(first);
      }
      expect(',');
      const divisor = sum();
      expect(')');
      return first % divisor;
    }
    if (token?.startsWith('$')) {
      const param = params[Number(token.slice(1)) - 1];
      assert.equal(typeof param, 'number', `param ${token} should be numeric`);
      return param as number;
    }
    assert.match(token ?? '', /^\d+(?:\.\d+)?$/, `unexpected token ${token}`);
    return Number(token);
  };
  const product = (): number => {
    let result = primary();
    while (tokens[position] === '*' || tokens[position] === '/') {
      result = next() === '*' ? result * primary() : result / primary();
    }
    return result;
  };
  const sum = (): number => {
    let result = product();
    while (tokens[position] === '+' || tokens[position] === '-') {
      result = next() === '+' ? result + product() : result - product();
    }
    return result;
  };

  const result = sum();
  assert.equal(position, tokens.length, `unparsed SQL: ${text}`);
  return result;
}

function serverCoordinates(layoutId: number, holeId: number) {
  const { x, y } = moonBoardZoneCoordinates(layoutId, sql.raw(String(holeId)));
  return { x: evaluateCoordinateSql(x), y: evaluateCoordinateSql(y) };
}

function clientCoordinates(layoutId: number, holeId: number) {
  const details = getMoonBoardDetails({ layout_id: layoutId, set_ids: [] });
  const hold = details.holdsData.find((candidate) => candidate.id === holeId);
  assert.ok(hold, `layout ${layoutId} should render hold ${holeId}`);
  return svgToGrid(hold.cx, hold.cy, {
    boardWidth: details.boardWidth,
    boardHeight: details.boardHeight,
    edgeLeft: details.edge_left,
    edgeRight: details.edge_right,
    edgeBottom: details.edge_bottom,
    edgeTop: details.edge_top,
  });
}

function assertClose(actual: number, expected: number, label: string) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: server ${actual} vs client ${expected}`);
}

void describe('moonBoardZoneCoordinates', () => {
  for (const [layoutKey, layout] of Object.entries(MOONBOARD_LAYOUTS)) {
    void it(`matches the client zone frame for every cell on ${layoutKey}`, () => {
      const { holdsData } = getMoonBoardDetails({ layout_id: layout.id, set_ids: [] });
      for (const { id: holeId } of holdsData) {
        const server = serverCoordinates(layout.id, holeId);
        const client = clientCoordinates(layout.id, holeId);
        assertClose(server.x, client.x, `${layoutKey} hold ${holeId} x`);
        assertClose(server.y, client.y, `${layoutKey} hold ${holeId} y`);
      }
    });
  }

  void it('puts A1 bottom-left and K18 top-right on the standard board', () => {
    const layoutId = MOONBOARD_LAYOUTS['moonboard-2016'].id;
    const bottomLeft = serverCoordinates(layoutId, coordinateToHoldId('A1'));
    const topRight = serverCoordinates(layoutId, coordinateToHoldId('K18'));

    // Inside the 0..11 x 0..18 edges, A1 left of and below K18.
    for (const point of [bottomLeft, topRight]) {
      assert.ok(point.x > 0 && point.x < 11);
      assert.ok(point.y > 0 && point.y < 18);
    }
    assert.ok(bottomLeft.x < topRight.x);
    assert.ok(bottomLeft.y < topRight.y);
  });

  void it('puts K12 in the top row of the Mini board', () => {
    const layoutId = MOONBOARD_LAYOUTS['mini-moonboard-2020'].id;
    const topRight = serverCoordinates(layoutId, coordinateToHoldId('K12'));
    const belowIt = serverCoordinates(layoutId, coordinateToHoldId('K11'));

    assert.ok(topRight.y < 12 && topRight.y > belowIt.y);
  });
});
