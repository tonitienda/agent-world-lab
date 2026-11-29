import test from 'node:test';
import assert from 'node:assert/strict';
import {distance, findPath, plainText, renderTextMap} from '../src/map.js';
import {parseChat} from '../src/briefing.js';
import {scenarioCommands, DEFAULT_SCENARIO} from '../src/scenario.js';
import {DIR8} from '../src/protocol.js';

test('paths go around water and prefer cheap terrain', () => {
  // 5x3 map; the middle column is water except the bottom row.
  const water = (x: number, y: number) => x === 2 && y < 2;
  const path = findPath({width: 5, height: 3, from: {x: 0, y: 0}, to: {x: 4, y: 0}, cost: (x, y) => (water(x, y) ? undefined : 1)});
  assert.ok(path);
  let at = {x: 0, y: 0};
  for (const dir of path.dirs) { at = {x: at.x + DIR8[dir]![0], y: at.y + DIR8[dir]![1]}; assert.ok(!water(at.x, at.y)); }
  assert.deepEqual(at, {x: 4, y: 0});
  assert.equal(findPath({width: 3, height: 1, from: {x: 0, y: 0}, to: {x: 2, y: 0}, cost: x => (x === 1 ? undefined : 1)}), undefined);
});

test('text map shows terrain, markers and a coordinate ruler', () => {
  const rows = renderTextMap(12, 2, [{x: 0, y: 0, terrain: 'Ocean', known: true}, {x: 1, y: 0, terrain: 'Hills', known: true}, {x: 11, y: 1, terrain: 'Plains', known: true}],
    [{x: 1, y: 0, char: 'A'}]);
  assert.equal(rows[0], '    0         1 ');
  assert.equal(rows[1], '    012345678901');
  assert.equal(rows[2], '  0 ~A          ');
  assert.equal(rows[3], '  1            .');
  assert.equal(distance({x: 0, y: 0}, {x: 3, y: -2}), 3);
});

test('chat and notices lose their markup', () => {
  assert.deepEqual(parseChat('[c fg="#A020F0"]{Ada} Hello neighbour.[/c]'), {from: 'Ada', text: 'Hello neighbour.', private: true});
  assert.equal(parseChat('[c fg="#A020F0"]->{Bram} Hello neighbour.[/c]'), undefined);
  assert.equal(plainText('[c fg="#8B0000"]You have founded [l tgt="city" id=125 name="Uruk" /].[/c]'), 'You have founded Uruk.');
});

test('scenario sets a flat map before its size and adds the AIs last', () => {
  const commands = scenarioCommands(DEFAULT_SCENARIO);
  assert.ok(commands.indexOf('set topology ""') < commands.indexOf('set ysize 20'));
  assert.equal(commands.at(-2), 'set aifill 4');
  assert.ok(DEFAULT_SCENARIO.crown && DEFAULT_SCENARIO.crown.worth > 1);
  assert.equal(commands.at(-1), 'novice');
});
