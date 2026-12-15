# Herní stůl

## Hra přes web

Hostitel otevře svůj odkaz a v herní ploše zkopíruje pozvánku pro tři nebo čtyři hráče. Pozvánka se otevře přímo v prohlížeči. Všechna zařízení sdílejí jednu herní místnost. [Webová hra](https://herni-stul-lan-partie.comfortingpineapple16.chatgpt.site/)

Pokud se zobrazí vstupní obrazovka, lze na ní vložit celý odkaz z pozvánky nebo kód. Kód pro hráče lze zkopírovat v hostitelské ploše.

## Hra na jedné Wi-Fi

1. Na hostitelském počítači otevři složku projektu a spusť `npm start` s Node.js 22 nebo novějším. Hra nemá žádné balíčky k instalaci.
2. V terminálu vyber vypsanou adresu, která není `localhost`. Otevři tutéž adresu na hostitelském zařízení a na třech nebo čtyřech dalších zařízeních připojených ke stejné síti.
3. Na prvním zařízení zvol **Hostovat**. Ostatní zvolí **Hrát** a uloží různá jména. Hostitel vygeneruje náhled mapy a schválí ho, jakmile se připojí alespoň tři pojmenovaní hráči.
4. Po schválení mapy začnou hráči házet kostkami o pořadí a rozmísťovat první vesnice a cesty. Další průběh popisuje [stránka pravidel](rules.html).

Po obnovení stránky se zařízení vrátí do své role a rozehrané hry. Vypnutí serveru vymaže aktuální místnost.

## Ověření

- `npm test` spustí automatické kontroly pravidel, místnosti a celé partie.
- `python3 testing/lan-browser.py` zkontroluje sdílenou hru a chování při nedostupném serveru v Chromium. Vyžaduje Python Playwright a Chromium. Cestu k prohlížeči lze nastavit proměnnou `CHROMIUM_PATH`.
- `python3 testing/web-browser.py` zkontroluje pozvánky a sdílení hry mezi samostatnými prohlížeči proti místnímu testovacímu serveru.

## Sestavení webové verze

Po `npm ci` spusť `npm run build:web -- <ID projektu Sites>`. Sestavení vytvoří Worker v `dist/server/index.js` a manifest pro Sites. Nasazení používá databázovou vazbu `DB`, migrace ve složce `drizzle` a tajné proměnné `HOST_KEY`, `PLAYER_KEY` a `SESSION_SECRET`.
