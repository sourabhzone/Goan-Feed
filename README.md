# Goan Feed

Local news from across Goa, for the town you're in or any town you choose.
It's an installable web app (PWA): it runs in any browser and can be added to the
home screen or desktop on Android, iPhone/iPad, Windows, macOS and Linux.

**Live:** https://sourabhzone.github.io/Goan-Feed/

## How it works

- **News collection:** `.github/workflows/update-news.yml` runs every 30 minutes.
  It runs `scripts/fetch-news.js`, which reads the Goa outlets' RSS feeds plus a
  Google News search for each town. It tags every story with the towns it
  mentions and commits the result to `news.json`.
- **The app:** a static page (`index.html`, `app.js`, `styles.css`) that reads
  `news.json`.
  - **Near me** uses the device's location to find the nearest town and shows
    stories from towns within 10 km.
  - **The town picker** lists every town in `towns.json`. If a town has few
    recent stories, nearby towns are included and the app says so.
  - The last choice is remembered. With the service worker (`sw.js`), the app
    opens offline with the last news it loaded.

## Run locally

```bash
npm install
npm run fetch-news   # builds news.json
npm start            # http://localhost:8080
```

## Add a town

Add an entry to `towns.json` with `name`, `aliases` (other spellings),
`lat`, `lon` and `region`. It's picked up on the next news update.

## Add a news source

Add its RSS feed URL to `OUTLET_FEEDS` in `scripts/fetch-news.js`.
