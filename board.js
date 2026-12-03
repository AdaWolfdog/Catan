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
  ['Les', 4], ['Pastvina', 4], ['Pole', 3], ['Důl', 3], ['Hory', 3], ['Jezero', 1],
];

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
  const gaps = [4, 4, 4, 3, 3, 3, 3, 3, 3];
  for (let index = gaps.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [gaps[index], gaps[swap]] = [gaps[swap], gaps[index]];
  }

  let position = Math.floor(random() * perimeter.length);
  const ports = gaps.map(gap => {
    const { tile, edge } = perimeter[position];
    position = (position + gap) % perimeter.length;
    return { tile, edge };
  });

  return { tiles, ports };
}
