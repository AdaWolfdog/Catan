import { edges, vertices } from "./board.js";

export function longestRoute(roads, lots, slot) {
  const owned = roads.flatMap((owner, edge) => owner === slot ? [edge] : []);
  const edgeBits = new Map(owned.map((edge, index) => [edge, 1 << index]));
  let best = 0;

  function walk(vertex, used, length) {
    best = Math.max(best, length);
    const lot = lots[vertex];
    if (length && lot && lot.owner !== slot) return;
    for (const edge of vertices[vertex].edges) {
      const bit = edgeBits.get(edge);
      if (!bit || (used & bit)) continue;
      const [first, second] = edges[edge];
      walk(first === vertex ? second : first, used | bit, length + 1);
    }
  }

  const starts = new Set(owned.flatMap(edge => edges[edge]));
  for (const vertex of starts) walk(vertex, 0, 0);
  return best;
}

export function awardHolder(previous, values, minimum) {
  const maximum = Math.max(0, ...values.filter(Number.isFinite));
  if (maximum < minimum) return null;
  const leaders = values.flatMap((value, slot) => value === maximum ? [slot] : []);
  if (leaders.length === 1) return leaders[0];
  return leaders.includes(previous) ? previous : null;
}

export function publicScore(state, slot) {
  const { lots, awards, players } = state;
  const points = lots.reduce((total, lot) => {
    if (lot?.owner !== slot) return total;
    return total + (lot.kind === "city" ? 2 : 1);
  }, 0);
  return points + players[slot].revealedPoints +
    (awards.road === slot ? 2 : 0) + (awards.army === slot ? 2 : 0);
}
