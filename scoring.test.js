import test from "node:test";
import assert from "node:assert/strict";
import { edges, tileEdges, vertices } from "./board.js";
import { longestRoute, awardHolder, publicScore } from "./scoring.js";

function roadsFor(ids) {
  const roads = edges.map(() => null);
  ids.forEach(edge => { roads[edge] = 0; });
  return roads;
}

test("a full hexagon counts as a continuous route without using an edge twice", () => {
  assert.equal(longestRoute(roadsFor(tileEdges[9]), [], 0), 6);
});

test("a three-way fork counts two edges and a foreign settlement cuts the junction", () => {
  const junction = vertices.findIndex(({ edges: incident }) => incident.length === 3);
  const roads = roadsFor(vertices[junction].edges);
  assert.equal(longestRoute(roads, [], 0), 2);
  assert.equal(longestRoute(roads, { [junction]: { owner: 0, kind: "city" } }, 0), 2);
  assert.equal(longestRoute(roads, { [junction]: { owner: 1, kind: "village" } }, 0), 1);
});

test("an eligible incumbent keeps a tied award and loses it after a cut", () => {
  assert.equal(awardHolder(1, [5, 5], 5), 1);
  assert.equal(awardHolder(2, [8, 8, 4], 5), null);
  assert.equal(awardHolder(null, [8, 9], 5), 1);
  assert.equal(awardHolder(0, [4, 3], 5), null);
  assert.equal(awardHolder(0, [3, 4], 3), 1);
});

test("the public score excludes hidden cards and adds both awards", () => {
  const state = {
    lots: [{ owner: 0, kind: "village" }, { owner: 0, kind: "city" }],
    players: [{ revealedPoints: 1, cards: [{ type: "point" }] }],
    awards: { road: 0, army: 0 },
  };
  assert.equal(publicScore(state, 0), 8);
});
