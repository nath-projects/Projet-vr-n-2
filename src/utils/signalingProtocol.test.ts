import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOM_CODE_LENGTH,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  parseSignalingPayload,
} from './signalingProtocol';

test('generateRoomCode produces valid 6-character codes without ambiguous glyphs', () => {
  const deterministicBytes = new Uint8Array([0, 1, 2, 3, 4, 5]);
  const code = generateRoomCode(deterministicBytes);
  assert.equal(code.length, ROOM_CODE_LENGTH);
  assert.equal(isValidRoomCode(code), true);
  assert.equal(code.includes('O'), false);
  assert.equal(code.includes('0'), false);
  assert.equal(code.includes('I'), false);
  assert.equal(code.includes('1'), false);
});

test('normalizeRoomCode uppercases, strips non-alphanumeric chars, and truncates', () => {
  assert.equal(normalizeRoomCode('ab-3x 9k!z'), 'AB3X9K');
  assert.equal(normalizeRoomCode('  xy23  '), 'XY23');
});

test('isValidRoomCode rejects wrong lengths and disallowed characters', () => {
  assert.equal(isValidRoomCode('ABC234'), true);
  assert.equal(isValidRoomCode('ABC23'), false);
  assert.equal(isValidRoomCode('AB0234'), false);
  assert.equal(isValidRoomCode('ABI234'), false);
});

test('parseSignalingPayload validates object structure with string type', () => {
  assert.deepEqual(parseSignalingPayload('{"type":"room:create","role":"sender"}'), {
    type: 'room:create',
    role: 'sender',
  });
  assert.equal(parseSignalingPayload('not-json'), null);
  assert.equal(parseSignalingPayload('[]'), null);
  assert.equal(parseSignalingPayload('{"role":"sender"}'), null);
});
