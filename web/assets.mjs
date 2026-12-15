import { readFile } from "node:fs/promises";

const staticFiles = [
  "index.html", "host.html", "player.html", "rules.html", "styles.css",
  "room-ui.js", "player.js", "map-view.js", "game.js", "board.js", "scoring.js",
];

const contentTypes = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};

export async function loadAssets() {
  const entries = await Promise.all(staticFiles.map(async (name) => {
    const extension = name.split(".").at(-1);
    const body = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
    return [`/${name}`, { type: contentTypes[extension], body }];
  }));
  return new Map(entries);
}
