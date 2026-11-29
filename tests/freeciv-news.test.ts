import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worldNews, type NewsSnapshot} from '../scripts/freeciv-news.js';

const players = [{id: 0, name: 'Ada', cities: 1, score: 1, alive: true}, {id: 1, name: 'Bram', cities: 1, score: 1, alive: true},
  {id: 2, name: 'Kan Ek\'', cities: 1, score: 1, alive: true}, {id: 3, name: 'Keepers', cities: 3, score: 0, alive: true}];
const city = (owner: number, id: number, name: string) => ({owner, id, name, x: id, y: 1, size: 1});
const snap = (turn: number, cities: NewsSnapshot['cities'], relations: number[][] = []): NewsSnapshot =>
  ({turn, players: players.map(p => ({...p, cities: cities.filter(c => c.owner === p.id).length})), cities, relations, crown: {id: 9, name: 'Crown', worth: 3}});

test('computer players founding, capturing and fighting become news; stale relation reports do not', () => {
  const base = [city(0, 1, 'Babylon'), city(1, 2, 'Carthage'), city(2, 3, 'Kaan'), city(3, 9, 'Crown')];
  const news = worldNews([
    snap(1, base, [[1, 2, 2, 0]]),
    snap(2, [...base, city(2, 4, 'Popo')], [[1, 2, 1, 0], [1, 2, 2, 1]]),   // a stale war report from a third party, a party says ceasefire
    snap(3, [city(2, 1, 'Babylon'), ...base.slice(1), city(2, 4, 'Popo')], [[1, 2, 1, 1]]),
    snap(4, [city(2, 1, 'Babylon'), ...base.slice(1), city(2, 4, 'Popo')], [[1, 2, 1, 1]]),
  ], {agents: ['Ada', 'Bram'], guardian: 'Keepers'});
  const texts = news.map(n => `${n.turn} ${n.text}`);
  assert.ok(texts.includes("2 Kan Ek' founds Popo."));
  assert.ok(texts.includes("3 Kan Ek' takes Babylon from Ada."));
  assert.ok(texts.includes("3 Bram and Kan Ek' are at war."));
  assert.equal(texts.filter(t => t.includes('war')).length, 1);
  assert.ok(news.every(n => n.cpu));
});
