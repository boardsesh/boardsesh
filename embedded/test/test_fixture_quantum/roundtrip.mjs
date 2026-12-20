import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { BOARD_LAYER_COLORS } from '../../../packages/shared/board-layers/src/layers.ts';
import {
  canonicalQuantumUuid,
  encodeQuantumActivation,
  encodeQuantumRosterRequest,
  encodeQuantumTurnOffUser,
  parseQuantumBroadcast,
} from '../../../packages/shared/quantum-ble-protocol/src/codec.ts';

const id = (index) => canonicalQuantumUuid(index.toString(16).padStart(32, '0'));
const players = BOARD_LAYER_COLORS.map(({ hex }, index) => ({
  routeId: id(index + 1),
  userId: id(index + 11),
  color: Number.parseInt(hex.slice(1), 16),
  remainingSeconds: 0xffff,
}));
const commands = players.map((player, index) => encodeQuantumActivation({ ...player, diodeIds: [index + 1] }));
commands.push(encodeQuantumRosterRequest(), encodeQuantumTurnOffUser(players[1].userId), encodeQuantumRosterRequest());

const output = execFileSync('vp', ['exec', process.argv[2], ...commands.map((frame) => Buffer.from(frame).toString('hex'))], {
  encoding: 'utf8',
});
const replies = output.trim().split('\n').map((line) => parseQuantumBroadcast(Buffer.from(line, 'hex')));
assert.equal(replies.length, commands.length);
for (const [index] of players.entries()) {
  assert.deepEqual(replies[index].players, players.slice(0, index + 1));
}
assert.deepEqual(replies.at(-3).players, players);
assert.equal(replies.at(-2).userId, players[1].userId);
assert.deepEqual(replies.at(-1).players, players.filter((_, index) => index !== 1));
