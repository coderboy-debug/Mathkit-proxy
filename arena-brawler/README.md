# Pulse Arena

`Pulse Arena` ist ein eigenstaendiger Browser-Prototyp fuer einen 3v3 Arena-Brawler. Das Projekt ist absichtlich **keine 1:1-Kopie** von `Brawl Stars`, sondern ein originales Grundgeruest mit aehnlichem Genre-Gefuehl.

## Features

- 3v3 Match mit Spielerfigur plus Bot-Teams
- Schiessen, Health Bars, Respawn, Score bis 10 KOs
- Power Cells als Pickups fuer mehr Leben, Schaden und schnellere Super-Ladung
- Universal-Super als Dash mit Flaechenschaden
- Desktop- und einfache Touch-Steuerung

## Start

Direkt im Browser:

1. [index.html](/Users/eliasnoesel/Documents/New%20project/arena-brawler/index.html) oeffnen

Oder per lokalem Server:

```bash
cd "/Users/eliasnoesel/Documents/New project/arena-brawler"
python3 -m http.server 8000
```

Dann im Browser `http://localhost:8000` oeffnen.

## Controls

- `WASD` oder Pfeiltasten: Bewegung
- Maus: Zielen
- Linksklick oder `Space`: Schiessen
- `Shift` oder Rechtsklick: Super
- `R`: Neues Match
