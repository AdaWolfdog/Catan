#!/usr/bin/env python3
"""Exercise the LAN server using a host and four separate Chromium contexts."""

import os
import subprocess
import time
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]


def snapshot(page, url):
    response = page.request.get(url + "api/room")
    assert response.ok, response.text()
    return response.json()


def await_state(page, url, predicate):
    for _ in range(60):
        state = snapshot(page, url)
        if predicate(state):
            return state
        time.sleep(0.1)
    raise AssertionError(f"Room did not reach expected state: {state}")


def run(browser, url):
    errors = []

    def open_page(route, width):
        context = browser.new_context(viewport={"width": width, "height": 900})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url + route)
        return page

    host = open_page("host.html", 1280)
    host.locator("#room-host").wait_for()
    players = []
    for index in range(4):
        player = open_page("player.html", 390 if index == 0 else 680)
        player.locator("#player-name").fill(f"Hráč {index + 1}")
        player.locator("#player-name-form button").click()
        await_state(player, url, lambda state: state["players"][index] == f"Hráč {index + 1}")
        players.append(player)

    board = await_state(host, url, lambda state: state["ready"])["board"]
    host.locator("#room-start").click()
    preview = await_state(host, url, lambda state: state["stage"] == "preview")
    assert preview["board"] != board
    host.locator("#regenerate-map").click()
    await_state(host, url, lambda state: state["board"] != preview["board"])
    host.locator("#approve-map").click()
    state = await_state(host, url, lambda room: room["stage"] == "game")
    for _ in range(32):
        game = state["game"]
        if game["phase"] == "setup":
            break
        slot = game["initiative"]["eligible"][0]
        players[slot].locator("#roll-dice").click()
        state = await_state(host, url, lambda room: room["game"]["revision"] > game["revision"])
    assert state["game"]["phase"] == "setup"

    for _ in range(16):
        game = state["game"]
        player = players[game["turn"]]
        form = player.locator("#site-form")
        form.wait_for()
        player.locator("#site-select").select_option(index=0)
        form.locator('button[type="submit"]').click()
        state = await_state(host, url, lambda state: state["game"]["revision"] > game["revision"])

    game = state["game"]
    assert game["turn"] == game["order"][0]
    assert game["phase"] == "roll"
    assert sum(road is not None for road in game["roads"]) == 8
    assert sum(lot is not None for lot in game["lots"]) == 8
    assert game["own"] is None

    first = players[game["turn"]]
    own = snapshot(first, url)["game"]["own"]
    first.reload()
    first.locator("#roll-dice").click()
    rolled = await_state(host, url, lambda state: state["game"]["phase"] == "actions")["game"]
    assert snapshot(first, url)["role"] == "player"
    assert sum(own["hand"]) in (1, 2, 3)
    assert rolled["roll"]["total"] == sum(rolled["roll"]["dice"])
    host.wait_for_function(
        """faces => JSON.stringify([...document.querySelectorAll('#host-roll .die')]
            .map(die => Number(die.getAttribute('aria-label')))) === JSON.stringify(faces)""",
        arg=rolled["roll"]["dice"],
    )
    for player in players:
        assert player.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert host.request.get(url + "rules.html").ok
    assert not errors, errors


with subprocess.Popen(
    ["node", "room-server.mjs"],
    cwd=ROOT,
    env={**os.environ, "PORT": "0"},
    stdout=subprocess.PIPE,
    text=True,
) as server:
    try:
        start = server.stdout.readline().strip()
        assert start.startswith("Game server ready at "), start
        url = start.removeprefix("Game server ready at ").rstrip("/") + "/"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium")
            )
            run(browser, url)
        print("PASS: preview, four-player initiative, all 16 placements, reload, normal roll and mobile layout")
    finally:
        server.terminate()
        server.wait(timeout=5)
