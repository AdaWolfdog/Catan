#!/usr/bin/env python3
"""Exercise the shared LAN room and its connection errors in Chromium."""

import os
import subprocess
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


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


def run(browser, url, player_count):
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
    for index in range(player_count):
        player = open_page("player.html", 390 if index == 0 else 680)
        name = f"Testovací borůvka {index + 1}"
        player.locator("#player-name").fill(name)
        player.locator("#player-name-form button").click()
        await_state(player, url, lambda state: state["players"][index] == name)
        players.append(player)

    board = await_state(host, url, lambda state: state["ready"])["board"]
    for index in range(player_count):
        host.locator(".host-player h2").nth(index).get_by_text(f"Testovací borůvka {index + 1}").wait_for()
    host.locator("#room-start").click()
    preview = await_state(host, url, lambda state: state["stage"] == "preview")
    assert preview["board"] != board
    host.locator("#regenerate-map").click()
    await_state(host, url, lambda state: state["board"] != preview["board"])
    for player in players:
        player.locator("#room-details").get_by_text("Hostitel připravuje mapu.").wait_for()
    host.locator("#approve-map").click()
    state = await_state(host, url, lambda room: room["stage"] == "game")
    for player in players:
        player.locator("#roll-dice").wait_for()
    for _ in range(32):
        game = state["game"]
        if game["phase"] == "setup":
            break
        slot = game["initiative"]["eligible"][0]
        players[slot].locator("#roll-dice").click()
        state = await_state(host, url, lambda room: room["game"]["revision"] > game["revision"])
    assert state["game"]["phase"] == "setup"

    for _ in range(4 * player_count):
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
    assert sum(road is not None for road in game["roads"]) == 2 * player_count
    assert sum(lot is not None for lot in game["lots"]) == 2 * player_count
    assert game["own"] is None

    first = players[game["turn"]]
    before_reload = snapshot(first, url)
    first.route("**/api/room", lambda route: route.abort("failed"))
    first.locator("#room-error").wait_for()
    assert first.locator("#room-player").is_hidden()
    first.unroute("**/api/room")
    first.locator("#roll-dice").wait_for()
    first.reload()
    after_reload = snapshot(first, url)
    assert after_reload["role"] == "player"
    assert after_reload["slot"] == before_reload["slot"]
    assert after_reload["game"]["round"] == game["round"]
    assert after_reload["game"]["own"]["hand"] == before_reload["game"]["own"]["hand"]
    first.locator("#roll-dice").click()
    rolled = await_state(host, url, lambda state: state["game"]["phase"] == "actions")["game"]
    assert snapshot(first, url)["role"] == "player"
    assert sum(before_reload["game"]["own"]["hand"]) in (1, 2, 3)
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


def run_static_and_failures(browser, url):
    context = browser.new_context()
    page = context.new_page()
    pages_url = "https://smoke.github.io/Catan/"
    api_requests = []

    def pages_proxy(route):
        path = route.request.url.removeprefix(pages_url)
        if path == "api/room":
            api_requests.append(path)
        response = route.fetch(url=url + path)
        route.fulfill(response=response)

    page.route(pages_url + "**", pages_proxy)
    page.goto(pages_url)
    page.locator("#online-instructions").wait_for()
    assert page.locator("#lan-instructions").is_hidden()
    assert page.locator("#room-choices").is_hidden()
    for path in ("host.html", "player.html"):
        page.goto(pages_url + path)
        page.wait_for_url(pages_url + "index.html")
        page.locator("#online-instructions").wait_for()
    assert not api_requests
    context.close()

    offline = browser.new_context()
    offline_page = offline.new_page()
    fail_api = {"mode": "404"}
    rejected = []

    def api_route(route):
        if route.request.url.endswith("api/room"):
            rejected.append(fail_api["mode"])
            if fail_api["mode"] == "404":
                route.fulfill(status=404, content_type="text/html", body="not found")
            elif fail_api["mode"] == "html":
                route.fulfill(status=200, content_type="text/html", body="<html>offline</html>")
            else:
                route.abort("failed")
        else:
            route.continue_()
    offline_page.route("**/*", api_route)
    offline_page.goto(url)
    offline_page.locator("#room-error").wait_for()
    offline_page.locator("#room-retry").wait_for()
    assert offline_page.locator("#room-choices").is_hidden()
    for mode in ("html", "network"):
        fail_api["mode"] = mode
        offline_page.locator("#room-retry").click()
        expect(offline_page.locator("#room-retry")).to_be_enabled()
        assert rejected[-1] == mode
        assert offline_page.locator("#room-choices").is_hidden()
    offline_page.unroute("**/*", api_route)
    offline_page.locator("#room-retry").click()
    offline_page.locator("#room-choices").wait_for(state="visible")
    offline.close()


def start_server():
    server = subprocess.Popen(["node", "room-server.mjs"], cwd=ROOT,
        env={**os.environ, "PORT": "0"}, stdout=subprocess.PIPE, text=True)
    start = server.stdout.readline().strip()
    assert start.startswith("Game server ready at "), start
    return server, start.removeprefix("Game server ready at ").rstrip("/") + "/"


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
    try:
        for count in (3, 4):
            server, url = start_server()
            try:
                run(browser, url, count)
            finally:
                server.terminate()
                server.wait(timeout=5)
        server, url = start_server()
        try:
            run_static_and_failures(browser, url)
        finally:
            server.terminate()
            server.wait(timeout=5)
        print("PASS: 3- and 4-player shared games, preview/reload/setup, static-host routing, offline retry")
    finally:
        browser.close()
