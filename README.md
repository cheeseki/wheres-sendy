# Where's Sendy?

Find your climbing crew — track high-level **Trip Plans** (who's at which crag and when) and micro-level **Daily Crag / Problem Plans** (who's climbing the same boulder or route tomorrow), privately shared via one or more **Group Codes**.

## Live Links & QR Code

- **Short URL**: https://tinyurl.com/wheres-sendy
- **Cloudflare Workers URL**: https://wheres-sendy.wecamp.workers.dev
- **GitHub Repo**: https://github.com/cheeseki/wheres-sendy

![Where's Sendy QR Code](./public/qr-wheres-sendy.png)

## Features

- **🗺️ Trips (High-Level)**: Organized by climbing destination (crag), showing dates, multi-select styles (Boulder / Sport / Trad), notes, and one-tap `+ Join`.
- **🪨 Daily Sends (Micro-Level)**: Organized by date & crag → target problem name, with 4-tier smart matching (case, apostrophes, leading `The`, trailing grades like `V4`/`5.11b`, spaceless, and typo tolerance), one-tap `+ Join`, and one-tap Leave.
- **🔒 Multi-Group Private Sharing**: Every post requires ≥ 1 Group Code (can share across multiple crews simultaneously); expired trips & daily plans are automatically hidden.

## Run Locally (macOS — Zero Dependencies)

```bash
ruby server.rb
```

Open `http://localhost:3001` on your Mac (or `http://<your-mac-ip>:3001` on your phone on the same Wi-Fi).

## Deployment (GitHub + Cloudflare Workers & D1)

Connected to Cloudflare Workers Builds with D1 database binding `DB` (`wheres-sendy-db`) configured in `wrangler.jsonc`. Every push to `main` automatically deploys to production.
