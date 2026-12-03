# Herní stůl

## Hra na jedné Wi-Fi

1. Na hostitelském počítači otevři složku projektu a spusť `npm start`. K tomu stačí mít nainstalovaný Node.js.
2. V terminálu se objeví adresa pro zařízení ve stejné síti. Otevři ji na hostitelském i na všech čtyřech hráčských zařízeních.
3. Na prvním zařízení zvol **Hostovat**. Na čtyřech hráčských zařízeních zvol **Hrát** a ulož různá jména.
4. Na hostiteli klikni na **Zahájit hru**. Hostitel ji může později ukončit. Ukončením se vygeneruje mapa pro další hru. Vypnutím serveru se seznam hráčů a rozehraná hra vymažou.

## Ukázka na GitHub Pages

Na obrazovce hostitele klikni čtyřikrát na **Otevřít kartu hráče** a v každé kartě ulož jiné jméno. Ukázka sdílí stav mezi kartami stejného prohlížeče. Pokud se ke staré ukázce potřebuješ vrátit od začátku, na úvodní stránce klikni na **Obnovit ukázku**.

## Zkušební tah

Hráči se střídají v pořadí připojení. Na začátku tahu hráč hodí dvěma kostkami a každý může náhodně dostat nula až dvě suroviny. Po hodu může aktivní hráč nabídnout směnu spoluhráči, stavět za vybrané suroviny nebo vyložit až dvě akční karty. Ukončením tahu předá hru dalšímu hráči a stáhne své nedokončené nabídky.

Zásoby a výsledky akcí jsou společné pro všechny připojené obrazovky. Produkce z mapy, konkrétní ceny staveb, umístění staveb a účinky akčních karet zatím čekají na vlastní pravidla.
