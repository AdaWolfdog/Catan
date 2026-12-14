import { centers, edges, terrainResources, tileEdges, vertices } from "./board.js";

const width = 640;
const height = 600;
const radius = 56;
const gridX = radius * Math.sqrt(3) / 2;
const gridY = radius / 2;
export const playerColors = ["#9d283c", "#14549a", "#875012", "#176856"];
const terrainStyles = { Les: "forest", Pastvina: "meadow", Pole: "field", Důl: "clay", Hory: "mountain", Poušť: "sand" };
const screenPoint = ([x, y]) => [width / 2 + x * gridX, height / 2 + y * gridY];

function element(tag, className, parent) {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

function position(node, [x, y]) {
  node.style.left = `${100 * x / width}%`;
  node.style.top = `${100 * y / height}%`;
}

function edgeLocation(id) {
  const [first, second] = edges[id].map((vertex) => screenPoint(vertices[vertex].point));
  const dx = second[0] - first[0];
  const dy = second[1] - first[1];
  return { midpoint: [first[0] + dx / 2, first[1] + dy / 2], angle: Math.atan2(dy, dx) };
}

function addPlayerMark(surface, kind, site, owner, names) {
  const node = element("span", `island-piece island-piece-${kind}`, surface);
  node.style.setProperty("--piece", playerColors[owner]);
  const name = { village: "Vesnice", city: "Město", road: "Cesta" }[kind];
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", `${name} hráče ${names[owner]}`);
  node.title = `${name} · ${names[owner]}`;
  if (kind === "road") {
    const { midpoint, angle } = edgeLocation(site);
    position(node, midpoint);
    node.style.rotate = `${angle}rad`;
  } else {
    position(node, screenPoint(vertices[site].point));
  }
}

export function renderMap(surface, { board, game, players }, selection) {
  const focusedSite = surface.contains(document.activeElement) ? document.activeElement.dataset.site : undefined;
  surface.replaceChildren();
  centers.forEach((point, index) => {
    const terrain = board.tiles[index];
    const resource = terrainResources[terrain];
    const tile = element("div", `island-tile terrain-${terrainStyles[terrain]}`, surface);
    position(tile, screenPoint(point));
    const number = board.numbers[index];
    if (number === game?.roll?.total) tile.classList.add("is-producing");
    if (number !== null) {
      const token = element("strong", "island-token", tile);
      token.textContent = number;
    }
    const label = element("span", "island-label", tile);
    label.textContent = terrain;
    tile.setAttribute("role", "img");
    tile.setAttribute("aria-label", resource ? `${terrain}, ${resource}, číslo ${number}` : terrain);
  });

  for (const { tile, edge, ratio, resource } of board.ports) {
    const { midpoint } = edgeLocation(tileEdges[tile][edge]);
    const [x, y] = screenPoint(centers[tile]);
    const port = element("span", "island-port", surface);
    position(port, [midpoint[0] + (midpoint[0] - x) * 0.67, midpoint[1] + (midpoint[1] - y) * 0.67]);
    port.textContent = resource ? `${resource} ${ratio}` : ratio;
    port.title = resource ? `Přístav · ${resource} ${ratio}` : `Obecný přístav · ${ratio}`;
  }

  game?.roads.forEach((owner, site) => {
    if (owner !== null) addPlayerMark(surface, "road", site, owner, players);
  });
  game?.lots.forEach((lot, site) => {
    if (lot) addPlayerMark(surface, lot.kind, site, lot.owner, players);
  });

  if (!selection) return;
  for (const site of selection.selected ?? []) {
    addPlayerMark(surface, "road", site, game.turn, players);
    surface.lastElementChild.classList.add("island-piece-planned");
  }
  for (const site of selection.sites) {
    const target = element("button", "island-choice", surface);
    target.type = "button";
    target.tabIndex = -1;
    target.dataset.site = site;
    target.textContent = site + 1;
    target.setAttribute("aria-label", selection.label(site));
    const point = selection.item === "road" ? edgeLocation(site).midpoint : screenPoint(vertices[site].point);
    position(target, point);
    target.addEventListener("click", () => selection.choose(site));
    if (target.dataset.site === focusedSite) target.focus({ preventScroll: true });
  }
}

const pipPositions = [
  [],
  [5],
  [1, 9],
  [1, 5, 9],
  [1, 3, 7, 9],
  [1, 3, 5, 7, 9],
  [1, 3, 4, 6, 7, 9],
];

export function renderDice(surface, rolls, names) {
  const key = JSON.stringify(rolls.map((roll) => [roll.dice, names[roll.slot ?? roll.turn]]));
  if (surface.dataset.dice === key) return;
  surface.dataset.dice = key;
  surface.replaceChildren();
  for (const roll of rolls) {
    const group = element("span", "dice", surface);
    const name = names[roll.slot ?? roll.turn];
    if (name) element("span", "dice-name", group).textContent = name;
    for (const face of roll.dice) {
      const die = element("span", "die", group);
      die.setAttribute("role", "img");
      die.setAttribute("aria-label", String(face));
      for (const pos of pipPositions[face]) {
        const pip = element("span", "pip", die);
        pip.style.gridArea = `${1 + Math.floor((pos - 1) / 3)} / ${1 + (pos - 1) % 3}`;
      }
    }
    element("strong", "dice-total", group).textContent = roll.total ?? roll.dice[0] + roll.dice[1];
  }
}

export function gameRolls(game) {
  if (!game) return [];
  const recent = game.recentRolls.slice(-1);
  if (recent.length) return recent;

  const latest = new Map(game.initiative.rolls.map((roll) => [roll.slot, roll]));
  return [...latest.values()];
}
