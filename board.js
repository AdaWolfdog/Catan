const directions = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
const positions = [];

for (let row = -2; row <= 2; row++) {
  for (let column = Math.max(-2, -row - 2); column <= Math.min(2, 2 - row); column++) {
    positions.push([column, row]);
  }
}

const indexByPosition = new Map(positions.map((position, index) => [position.join(','), index]));
const neighbors = positions.map(([column, row]) => directions.map(([dc, dr]) => (
  indexByPosition.get(`${column + dc},${row + dr}`)
)));

const corners = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
export const centers = positions.map(([column, row]) => [2 * column + row, 3 * row]);
export const vertices = [];
export const edges = [];
const vertexIds = new Map();
const edgeIds = new Map();

export const tileVertices = centers.map(([x, y], tile) => corners.map(([dx, dy]) => {
  const point = [x + dx, y + dy];
  const key = point.join(',');
  if (!vertexIds.has(key)) {
    vertexIds.set(key, vertices.length);
    vertices.push({ point, tiles: [], edges: [] });
  }
  const id = vertexIds.get(key);
  vertices[id].tiles.push(tile);
  return id;
}));

export const tileEdges = tileVertices.map((ids) => ids.map((first, index) => {
  const second = ids[(index + 1) % ids.length];
  const ends = first < second ? [first, second] : [second, first];
  const key = ends.join(',');
  if (!edgeIds.has(key)) {
    const id = edges.length;
    edgeIds.set(key, id);
    edges.push(ends);
    vertices[first].edges.push(id);
    vertices[second].edges.push(id);
  }
  return edgeIds.get(key);
}));

const perimeter = neighbors.flatMap((edges, tile) => edges.flatMap((neighbor, edge) => {
  if (neighbor !== undefined) return [];

  const [column, row] = positions[tile];
  const [dc, dr] = directions[edge];
  const midpointColumn = column + dc / 2;
  const midpointRow = row + dr / 2;
  const angle = Math.atan2(1.5 * midpointRow, Math.sqrt(3) * (midpointColumn + midpointRow / 2));
  return [{ tile, edge, angle }];
})).sort((first, second) => first.angle - second.angle);

const terrainCounts = [
  ['Les', 4], ['Pastvina', 4], ['Pole', 4], ['Důl', 3], ['Hory', 3],
];

export const terrainResources = Object.freeze({
  Les: 'Dřevo', Pastvina: 'Vlna', Pole: 'Obilí', Důl: 'Cihla', Hory: 'Kámen',
});

function shuffle(items, random) {
  for (let index = items.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [items[index], items[swap]] = [items[swap], items[index]];
  }
  return items;
}

function assignPortResources(ports, tiles, targetMatches, random) {
  const resources = shuffle(Object.values(terrainResources), random);
  const candidates = shuffle(ports.map(({ tile, edge }, index) => {
    const touchingTiles = [tile, neighbors[tile][(edge + 5) % 6], neighbors[tile][(edge + 1) % 6]];
    const touchingResources = new Set(touchingTiles.map(index => terrainResources[tiles[index]]));
    return { index, touchingResources };
  }), random);
  const assignments = Array(ports.length).fill(null);

  function assign(resourceIndex, allowedMatches) {
    if (resourceIndex === resources.length) return allowedMatches === 0;

    const resource = resources[resourceIndex];
    for (const { index, touchingResources } of candidates) {
      const matches = Number(touchingResources.has(resource));
      if (assignments[index] !== null || matches > allowedMatches) continue;

      assignments[index] = resource;
      if (assign(resourceIndex + 1, allowedMatches - matches)) return true;
      assignments[index] = null;
    }
    return false;
  }

  if (!assign(0, targetMatches)) return null;

  return ports.map((port, index) => {
    const resource = assignments[index];
    return { ...port, resource, ratio: resource === null ? '3:1' : '2:1' };
  });
}

const desert = indexByPosition.get('0,0');
const land = positions.map((_, index) => index).filter(index => index !== desert);
const terrainGroups = [null, [[]], [], []];

for (const tile of land) {
  const adjacent = neighbors[tile].filter(index => index !== undefined && index !== desert);
  for (const neighbor of adjacent) {
    if (tile < neighbor) terrainGroups[2].push([tile, neighbor]);
  }
  for (const [index, first] of adjacent.entries()) {
    for (const second of adjacent.slice(index + 1)) {
      // A triangle has three possible centers. Include it once.
      if (neighbors[first].includes(second) && tile > Math.min(first, second)) continue;
      terrainGroups[3].push([tile, first, second]);
    }
  }
}

function placeWithFewestOptions(indices, values, optionsFor, assign, undo) {
  let budget = 10000;
  function search() {
    if (--budget < 0) return false;
    let nextTile;
    let nextOptions;
    for (const tile of indices) {
      if (values[tile] !== null) continue;
      const options = optionsFor(tile);
      if (options.length === 0) return false;
      if (nextOptions === undefined || options.length < nextOptions.length) {
        nextTile = tile;
        nextOptions = options;
      }
    }
    if (nextOptions === undefined) return true;
    for (const option of nextOptions) {
      assign(nextTile, option);
      if (search()) return true;
      undo(nextTile, option);
      if (budget < 0) return false;
    }
    return false;
  }
  return search();
}

function makeTerrain(groupSize, random) {
  const tiles = Array(positions.length).fill(null);
  tiles[desert] = 'Poušť';
  const remaining = new Map(shuffle(terrainCounts.slice(), random));
  const order = shuffle(land.slice(), random);
  const group = terrainGroups[groupSize][Math.floor(random() * terrainGroups[groupSize].length)];
  const groupedTerrain = [...remaining.keys()][0];
  for (const tile of group) {
    tiles[tile] = groupedTerrain;
    remaining.set(groupedTerrain, remaining.get(groupedTerrain) - 1);
  }
  function optionsFor(tile) {
    const adjacent = new Set(neighbors[tile].map(index => tiles[index]));
    return [...remaining].filter(([terrain, count]) => count > 0 && !adjacent.has(terrain))
      .sort((first, second) => second[1] - first[1])
      .map(([terrain]) => terrain);
  }
  function assign(tile, terrain) {
    tiles[tile] = terrain;
    remaining.set(terrain, remaining.get(terrain) - 1);
  }
  function undo(tile, terrain) {
    tiles[tile] = null;
    remaining.set(terrain, remaining.get(terrain) + 1);
  }
  return placeWithFewestOptions(order, tiles, optionsFor, assign, undo) ? tiles : null;
}

function makeNumbers(tiles, random) {
  const numbers = tiles.map(() => null);
  const remaining = new Map(shuffle([
    [2, 1], [3, 2], [4, 2], [5, 2], [6, 2], [8, 2], [9, 2],
    [10, 2], [11, 2], [12, 1],
  ], random));
  const goodNumbers = new Set([5, 6, 8, 9]);
  const order = shuffle(land.slice(), random);
  const groups = new Map(terrainCounts.map(([terrain]) => [
    terrain, land.filter(tile => tiles[tile] === terrain),
  ]));
  function optionsFor(tile) {
    const groupNumbers = groups.get(tiles[tile]).map(index => numbers[index]);
    const needsGood = groupNumbers.filter(number => number === null).length === 1
      && !groupNumbers.some(number => goodNumbers.has(number));
    const excluded = new Set([...groupNumbers, ...neighbors[tile].map(index => numbers[index])]);
    return [...remaining].filter(([number, count]) => (
      count > 0 && !excluded.has(number) && (!needsGood || goodNumbers.has(number))
    )).sort((first, second) => second[1] - first[1]).map(([number]) => number);
  }
  function assign(tile, number) {
    numbers[tile] = number;
    remaining.set(number, remaining.get(number) - 1);
  }
  function undo(tile, number) {
    numbers[tile] = null;
    remaining.set(number, remaining.get(number) + 1);
  }
  return placeWithFewestOptions(order, numbers, optionsFor, assign, undo) ? numbers : null;
}

function makePortSites(random) {
  // The perimeter has 30 edges, so nine ports need six gaps of three and three of four.
  const gaps = shuffle([4, 4, 4, 3, 3, 3, 3, 3, 3], random);

  let position = Math.floor(random() * perimeter.length);
  return gaps.map(gap => {
    const { tile, edge } = perimeter[position];
    position = (position + gap) % perimeter.length;
    return { tile, edge };
  });

}

export function generateBoard(random = Math.random) {
  const terrainRoll = random();
  const portRoll = random();
  const groupSize = terrainRoll < 0.9 ? 1 : terrainRoll < 0.97 ? 2 : 3;
  const targetMatches = portRoll < 0.87 ? 0 : portRoll < 0.97 ? 1 : 2;

  for (let attempt = 0; attempt < 64; attempt++) {
    const tiles = makeTerrain(groupSize, random);
    if (!tiles) continue;
    const ports = assignPortResources(makePortSites(random), tiles, targetMatches, random);
    if (!ports) continue;
    const numbers = makeNumbers(tiles, random);
    if (numbers) return { tiles, numbers, ports };
  }
  throw new Error('Unable to generate a board in the selected terrain and port categories.');
}
