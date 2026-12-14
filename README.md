# Herní stůl

## Hra na jedné Wi-Fi

1. Na hostitelském počítači otevři složku projektu a spusť `npm start` s Node.js 22 nebo novějším. Hra nemá žádné balíčky k instalaci.
2. V terminálu vyber vypsanou adresu, která není `localhost`. Otevři tutéž adresu na hostitelském zařízení a na třech nebo čtyřech dalších zařízeních připojených ke stejné síti.
3. Na prvním zařízení zvol **Hostovat**. Ostatní zvolí **Hrát** a uloží různá jména. Hostitel vygeneruje náhled mapy a schválí ho, jakmile se připojí alespoň tři pojmenovaní hráči.
4. Po schválení mapy začnou hráči házet kostkami o pořadí a rozmísťovat první vesnice a cesty. Další průběh popisuje [stránka pravidel](rules.html).

Po obnovení stránky se zařízení vrátí do své role a rozehrané hry. Vypnutí serveru vymaže aktuální místnost.

## GitHub Pages

[GitHub Pages](https://adawolfdog.github.io/Catan/) poskytují návod a stažení hry. Hráči se připojují přes síťovou adresu vypsanou hostitelským serverem. Všechna zařízení na této adrese sdílejí jednu místnost.

## Ověření

- `npm test` spustí automatické kontroly pravidel, místnosti a celé partie.
- `python3 testing/lan-browser.py` zkontroluje sdílenou hru a chování při nedostupném serveru v Chromium. Vyžaduje Python Playwright a Chromium. Cestu k prohlížeči lze nastavit proměnnou `CHROMIUM_PATH`.
