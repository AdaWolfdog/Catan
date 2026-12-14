# Herní stůl

## Hra na jedné Wi-Fi

1. Na hostitelském počítači otevři složku projektu a spusť `npm start` s Node.js 22 nebo novějším. Hra nemá žádné balíčky k instalaci.
2. V terminálu najdi vypsanou síťovou adresu. Otevři ji na hostitelském zařízení a na třech nebo čtyřech dalších zařízeních připojených ke stejné Wi-Fi.
3. Na prvním zařízení zvol **Hostovat**. Ostatní zvolí **Hrát** a uloží různá jména. Hostitel může vygenerovat a schválit náhled mapy, jakmile se připojí alespoň tři pojmenovaní hráči.
4. Všichni si hodí o pořadí a rozmístí první dvě vesnice a cesty. Další průběh popisuje [stránka pravidel](rules.html).

Po obnovení stránky se zařízení vrátí do své role a rozehrané hry. Vypnutí serveru vymaže aktuální místnost.

## Ukázka na GitHub Pages

Na obrazovce hostitele použij **Otevřít kartu hráče** třikrát nebo čtyřikrát. V každé kartě ulož jiné jméno. Ukázka sdílí stav mezi kartami stejného prohlížeče. Tlačítko **Obnovit ukázku** je na úvodní stránce.

## Ověření

- `npm test` spustí automatické kontroly pravidel, místnosti a celé partie.
- `python3 testing/lan-browser.py` provede zkoušku hostitele a čtyř nezávislých hráčských relací v Chromium. Vyžaduje Python Playwright a Chromium. Cestu k prohlížeči lze nastavit proměnnou `CHROMIUM_PATH`.
