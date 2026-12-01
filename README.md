# Workflow-builder

Eén HTML-bestand waarmee je een workflow tekent: blokken met tekst, pijlen ertussen, exporteren als PNG. Met gedeelde werkruimtes, zodat je samen met iemand anders in dezelfde workflow kunt werken.

## Gebruik

- **Stap** voegt een blok toe (je kunt meteen typen). Het blok komt onder het geselecteerde blok.
- **Pijl** → klik het startblok, dan het doelblok.
- **Dubbelklik** op een blok om de titel en tekst te wijzigen. **Dubbelklik** op een pijl om er tekst op te zetten (bijv. "ja" / "nee").
- Kleurstippen geven het geselecteerde blok een Lemnion-kleur.
- Slepen verplaatst een blok; de pijlen lopen automatisch mee.
- **PNG** downloadt het diagram als afbeelding (2x scherp, witte achtergrond).
- **Bewaar** / **Open** bewaren het diagram als JSON-bestand; tussentijds wordt alles in de browser opgeslagen.
- **Netjes zetten** zet alle blokken in één kolom; **Ongedaan** maakt de laatste wijziging ongedaan.

Werkt op desktop en mobiel.

## Documenten

De knop **Documenten** in de werkbalk opent een lijst met alle workflows die op de server staan: naam, aantal blokken en pijlen, wanneer het laatst is bewerkt en wie er nu in zit.

- **Nieuw** maakt een lege workflow.
- Op een regel klikken opent die workflow (en je zit meteen samen in dezelfde).
- **✎** wijzigt de naam, **×** verwijdert de workflow.

## Samenwerken

De collab-versie draait op de Mac mini en is alleen bereikbaar via Tailscale:

```
https://jacobs-mac-mini.tail46ba4a.ts.net     (https, geen poort)
http://workflow.lemnion.nl:8095              (eigen naam, met poort)
```

`.internal` werkt niet: dat domein bestaat alleen binnen een eigen DNS. Daarvoor is een split-DNS-regel in de Tailscale-admin nodig plus een DNS-server op poort 53 (root).

1. Open de pagina en klik rechtsboven op **Samenwerken**. Je krijgt een eigen werkruimte.
2. Klik op **Deel-link** en stuur die naar de ander. Wie de link opent, zit in dezelfde workflow.
3. Wijzigingen komen direct binnen. Bovenin staat wie er nog meer in de workflow zit.
4. **Stop** verlaat de werkruimte; het diagram blijft lokaal bewaard.

Werkruimtes worden op de server bewaard in `data/<code>.json`, dus na een herstart staat alles er nog.

## Server

```bash
npm install
node server.js        # poort 8095
```

De server start automatisch via de Hermes watchdog (`~/.hermes/scripts/workflow-server-watchdog.sh`, cron elke 2 minuten) en herstart zichzelf als hij stopt.

Op GitHub Pages werkt de editor ook, maar zonder samenwerken: daar is `config.js` afwezig, dus de samenwerk-knop verschijnt niet.
