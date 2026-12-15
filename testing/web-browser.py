#!/usr/bin/env python3
"""Verify the hosted invitation flow against one durable SQLite-backed room."""

import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
HOST_KEY = "browser-test-host-key"
PLAYER_KEY = "browser-test-player-key"
SESSION_SECRET = "browser-test-signing-key"


def verify(browser, url):
    origin = url.rstrip("/")
    guest = browser.new_page()
    guest.goto(url)
    guest.locator("#invite-required").wait_for()
    forbidden = guest.request.get(url + "api/room")
    assert forbidden.status == 403
    assert forbidden.json()["code"] == "ROOM_INVITE_REQUIRED"
    invalid = guest.request.post(
        url + "api/access",
        headers={"Origin": origin},
        data={"key": PLAYER_KEY, "role": "host"},
    )
    assert invalid.status == 403
    guest.close()

    host = browser.new_page(viewport={"width": 1280, "height": 900})
    host.goto(url + "#host=" + HOST_KEY)
    host.locator("#room-host").wait_for()
    player_invite = host.locator("#invitation-link").input_value()
    assert urlsplit(player_invite).fragment == "join=" + PLAYER_KEY
    assert urlsplit(host.url).fragment == ""

    players = []
    for index in range(3):
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page.goto(player_invite)
        name = f"Online hráč {index + 1}"
        page.locator("#player-name").fill(name)
        page.locator("#player-name-form button").click()
        host.get_by_text(name, exact=True).wait_for()
        assert urlsplit(page.url).fragment == ""
        assert "invitation" not in page.request.get(url + "api/room").json()
        players.append(page)

    host.locator("#room-start").click()
    for page in players:
        page.get_by_text("Hostitel připravuje mapu.", exact=False).wait_for()
    host.locator("#approve-map").click()
    for page in players:
        page.locator("#roll-dice").wait_for()

    before = players[0].request.get(url + "api/room").json()
    players[0].reload()
    players[0].locator("#roll-dice").wait_for()
    after = players[0].request.get(url + "api/room").json()
    assert before["slot"] == after["slot"]
    assert before["game"]["round"] == after["game"]["round"]
    assert before["players"] == after["players"]


def main():
    with subprocess.Popen(
        ["node", "testing/web-server.mjs"],
        cwd=ROOT,
        env={
            **os.environ,
            "PORT": "0",
            "HOST_KEY": HOST_KEY,
            "PLAYER_KEY": PLAYER_KEY,
            "SESSION_SECRET": SESSION_SECRET,
        },
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            prefix = "Web game ready at "
            output = server.stdout.readline().strip()
            assert output.startswith(prefix), output
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(
                    executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium")
                )
                verify(browser, output.removeprefix(prefix))
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)
    print("PASS: hosted invitation gates, independent browsers, shared map approval and reload")


if __name__ == "__main__":
    main()
