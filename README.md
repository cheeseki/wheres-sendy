# Where's Sendy?

Find your climbing crew — track high-level **Trip Plans** (who's at which crag and when) and micro-level **Daily Crag / Problem Plans** (who's climbing the same boulder or route tomorrow), privately shared via one or more **Group Codes**.

## Features

- **🗺️ Trips (High-Level)**: Share your crag, date range, climbing styles (multi-select: Boulder / Sport / Trad), notes, and contact across one or multiple Group Codes.
- **🪨 Daily Plans (Micro-Level)**: Share a specific date, crag/sector, and target problems/routes (e.g., `Plumber's Crack`, `Power Slave`) across your Group Codes.
- **🎯 Smart Problem Matching**: Combines route-name normalization (case, apostrophes, leading `The`, trailing grades like `V4`/`5.11b`), spaceless comparison, fuzzy typo tolerance (Levenshtein + token overlap), same-crag same-day fallback, and in-group route autocomplete.
- **🔒 Multi-Group & Author-Only Security**: Every post requires at least one Group Code (can apply multiple) plus a separate Personal Edit Passcode so only the author can edit or delete their post.

## Run Locally (macOS — Zero Dependencies)

```bash
ruby server.rb
```

Open `http://localhost:3001` on your Mac (or `http://<your-mac-ip>:3001` on your phone on the same Wi-Fi).
