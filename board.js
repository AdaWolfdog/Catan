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

function assignPortResources(ports, tiles, random) {
  const resources = shuffle(Object.values(terrainResources), random);
  const candidates = shuffle(ports.map(({ tile, edge }, index) => {
    const touchingTiles = [tile, neighbors[tile][(edge + 5) % 6], neighbors[tile][(edge + 1) % 6]];
    const touchingResources = new Set(touchingTiles.map(index => terrainResources[tiles[index]]));
    return { index, touchingResources };
  }), random);
  const assignments = Array(ports.length).fill(null);

  function assign(resourceIndex, allowedMatches) {
    if (resourceIndex === resources.length) return true;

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

  // Increase the match allowance only when no assignment fits the current limit.
  for (let allowedMatches = 0; allowedMatches <= resources.length; allowedMatches++) {
    if (assign(0, allowedMatches)) break;
  }

  return ports.map((port, index) => {
    const resource = assignments[index];
    return { ...port, resource, ratio: resource === null ? '3:1' : '2:1' };
  });
}

export function generateBoard(random = Math.random) {
  const tiles = Array(positions.length).fill(null);
  tiles[indexByPosition.get('0,0')] = 'Poušť';
  const remaining = new Map(terrainCounts);

  function placeTerrain() {
    let nextTile;
    let nextOptions;

    for (let tile = 0; tile < tiles.length; tile++) {
      if (tiles[tile] !== null) continue;

      const adjacent = new Set(neighbors[tile].map(neighbor => tiles[neighbor]));
      const options = [...remaining].filter(([terrain, count]) => count > 0 && !adjacent.has(terrain));
      if (options.length === 0) return false;
      if (nextOptions === undefined || options.length < nextOptions.length) {
        nextTile = tile;
        nextOptions = options;
      }
    }

    if (nextOptions === undefined) return true;

    // Use the more abundant terrain first while varying the order between boards.
    const choices = nextOptions.map(([terrain, count]) => ({ terrain, count, priority: count + random() }));
    choices.sort((first, second) => second.priority - first.priority);
    for (const { terrain, count } of choices) {
      tiles[nextTile] = terrain;
      remaining.set(terrain, count - 1);
      if (placeTerrain()) return true;
      remaining.set(terrain, count);
    }

    tiles[nextTile] = null;
    return false;
  }

  if (!placeTerrain()) throw new Error('No board fits the terrain counts.');

  // The perimeter has 30 edges, so nine ports need six gaps of three and three of four.
  const gaps = shuffle([4, 4, 4, 3, 3, 3, 3, 3, 3], random);

  let position = Math.floor(random() * perimeter.length);
  const ports = gaps.map(gap => {
    const { tile, edge } = perimeter[position];
    position = (position + gap) % perimeter.length;
    return { tile, edge };
  });

  return { tiles, ports: assignPortResources(ports, tiles, random) };
}
