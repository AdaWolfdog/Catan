import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBoard, centers, vertices, edges, tileVertices, tileEdges, terrainResources } from './board.js';

const adjacent = tileEdges.map((sides, tile) => sides.map(side => (
  tileEdges.findIndex((otherSides, otherTile) => otherTile !== tile && otherSides.includes(side))
)));
const coastline = tileEdges.flatMap((sides, tile) => sides.flatMap((side, edge) => {
  if (adjacent[tile][edge] !== -1) return [];
  const [first, second] = edges[side].map(vertex => vertices[vertex].point);
  return [{ tile, edge, angle: Math.atan2(first[1] + second[1], first[0] + second[0]) }];
})).sort((first, second) => first.angle - second.angle);
const terrainInventory = { Les: 4, Pastvina: 4, Pole: 4, Důl: 3, Hory: 3, Poušť: 1 };

function boardFor(terrainRoll, portRoll, seed) {
  const rolls = [terrainRoll, portRoll];
  return generateBoard(() => rolls.shift() ?? ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
}

function sameTerrainLinks(tiles) {
  return adjacent.flatMap((neighbors, tile) => neighbors
    .filter(index => index > tile && tiles[index] === tiles[tile])
    .map(index => [tile, index]));
}

function portMatches({ tiles, ports }) {
  return ports.filter(({ tile, edge, resource }) => (
    [tile, adjacent[tile][(edge + 5) % 6], adjacent[tile][(edge + 1) % 6]]
      .some(index => terrainResources[tiles[index]] === resource)
  )).length;
}

test('board preserves center geometry, inventory, and port spacing', () => {
  assert.deepEqual(centers, [
    [-2, -6], [0, -6], [2, -6], [-3, -3], [-1, -3], [1, -3], [3, -3],
    [-4, 0], [-2, 0], [0, 0], [2, 0], [4, 0], [-3, 3], [-1, 3], [1, 3], [3, 3],
    [-2, 6], [0, 6], [2, 6],
  ]);
  assert.equal(vertices.length, 54);
  assert.equal(edges.length, 72);
  for (const [tile, sides] of tileEdges.entries()) {
    assert.equal(sides.length, 6);
    assert.deepEqual(sides.map(side => edges[side]), tileVertices[tile].map((vertex, index) => (
      [vertex, tileVertices[tile][(index + 1) % 6]].sort((first, second) => first - second)
    )));
  }
  const { tiles, ports } = boardFor(0, 0, 12345);
  assert.equal(tiles[9], 'Poušť');
  for (const [terrain, count] of Object.entries(terrainInventory)) {
    assert.equal(tiles.filter(tile => tile === terrain).length, count);
  }
  const positions = ports.map(({ tile, edge }) => coastline.findIndex(site => (
    site.tile === tile && site.edge === edge
  ))).sort((a, b) => a - b);
  assert(positions.every(index => index >= 0));
  const gaps = positions.map((position, index) => (
    (positions[(index + 1) % positions.length] - position + coastline.length) % coastline.length
  ));
  assert.deepEqual(gaps.sort(), [3, 3, 3, 3, 3, 3, 4, 4, 4]);
  assert.deepEqual(ports.filter(port => port.ratio === '2:1').map(port => port.resource).sort(),
    Object.values(terrainResources).sort());
  assert.equal(ports.filter(port => port.ratio === '3:1' && port.resource === null).length, 4);
});

test('terrain and port categories use independent rolls and honor their boundaries', () => {
  const tripleShapes = new Set();
  for (const [terrainRoll, groupSize] of [[0.899999, 0], [0.9, 2], [0.969999, 2], [0.97, 3]]) {
    for (const [portRoll, matches] of [[0.869999, 0], [0.87, 1], [0.969999, 1], [0.97, 2]]) {
      for (let seed = 1; seed <= 12; seed++) {
        const board = boardFor(terrainRoll, portRoll, seed);
        const links = sameTerrainLinks(board.tiles);
        assert.equal(new Set(links.flat()).size, groupSize);
        if (groupSize === 3) tripleShapes.add(links.length);
        if (groupSize === 2) assert.equal(links.length, 1);
        assert.equal(portMatches(board), matches);
      }
    }
  }
  assert.deepEqual([...tripleShapes].sort(), [2, 3]);
});

test('numbers satisfy inventory, adjacency, and terrain constraints', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { tiles, numbers } = boardFor([0, 0.9, 0.97][seed % 3], 0.97, seed);
    assert.equal(numbers[9], null);
    assert.deepEqual(numbers.filter(Number.isInteger).sort((a, b) => a - b),
      [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12]);
    for (const [tile, number] of numbers.entries()) {
      if (number === null) continue;
      assert(adjacent[tile].every(index => numbers[index] !== number));
    }
    for (const terrain of Object.keys(terrainResources)) {
      const fieldNumbers = numbers.filter((_, index) => tiles[index] === terrain);
      assert.equal(new Set(fieldNumbers).size, fieldNumbers.length);
      assert(fieldNumbers.some(number => [5, 6, 8, 9].includes(number)));
    }
  }
});
