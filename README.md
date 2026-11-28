# Steam Data Exporter

A lightweight JavaScript tool that exports Steam profile, badge, trading card, and game data into a structured JSON file for personal analysis and AI-assisted insights.

## Features

- Steam profile, level, and XP
- Earned badges and unlock dates
- Trading card inventory
- Card collection progress and missing cards
- Remaining card drops
- Badge crafting availability
- Game library and playtime
- Automatic data validation
- Single JSON file export

## Requirements

- A web browser with Developer Tools
- A logged-in Steam account

No API keys, external libraries, installation, or build process required.

## Usage

1. Log in to Steam Community.
2. Open your Steam profile or badges page.
3. Open Developer Tools and select the **Console** tab.
4. Copy and paste the contents of `steam-export.js` into the console.
5. Wait for the export to complete.

The JSON file will be downloaded automatically.

## Output

```text
steam-export-YYYY-MM-DD.json
```

The exported data contains the following sections:

| Section | Description |
| --- | --- |
| `profile` | Steam profile, level, and XP |
| `summary` | Aggregated statistics |
| `badges` | Earned badges |
| `card_progress` | Card collection and crafting progress |
| `inventory` | Trading card inventory |
| `games` | Game list and playtime |
| `validation` | Data integrity checks |
| `warnings` | Data retrieval warnings |

## Privacy

All data is processed locally in your browser. The script does not transmit exported data to third-party servers.

## Limitations

- Steam Points are not included.
- The profile game count may differ from the retrieved game list.
- Badge unlock timestamps do not include timezone information.
- Changes to Steam Community may affect data retrieval.

## Disclaimer

This is an unofficial tool and is not affiliated with or endorsed by Valve Corporation or Steam.

## License

This project is licensed under the [MIT License](LICENSE).
