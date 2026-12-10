// Fetches the Goa RSS feeds and writes news.json for static hosting (GitHub Pages).
// Run by .github/workflows/update-news.yml on a schedule, or locally: npm run fetch-news
const fs = require('fs');
const path = require('path');
const Parser = require('rss-parser');

const RSS_FEEDS = {
  "Herald Goa": "https://heraldgoa.in/feed/",
  "The Navhind Times": "https://navhindtimes.in/feed/",
  "Gomantak Times": "https://www.gomantaktimes.com/feed/",
  "O Herald O": "https://oheraldo.in/feed/"
};

const parser = new Parser({
  timeout: 20000,
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GoanFeedBot/1.0; +https://github.com/sourabhzone/Goan-Feed)' }
});

const clean = (t) => (t || '').replace(/<\/?[^>]+(>|$)/g, '').trim().substring(0, 500);
const OUT = path.join(__dirname, '..', 'news.json');

(async () => {
  const results = await Promise.all(Object.entries(RSS_FEEDS).map(async ([sourceName, url]) => {
    try {
      const feed = await parser.parseURL(url);
      const items = (feed.items || []).map(item => ({
        title: clean(item.title),
        summary: clean(item.contentSnippet || item.description),
        url: item.link || '',
        sourceName,
        publishedDate: item.isoDate || item.pubDate || new Date().toISOString()
      }));
      console.log(`${sourceName}: ${items.length} items`);
      return items;
    } catch (e) {
      console.error(`${sourceName}: FAILED - ${e.message || e}`);
      return null;
    }
  }));

  const ok = results.filter(Boolean);
  if (ok.length === 0) {
    // Keep the previous news.json rather than wiping the site.
    console.error('All feeds failed; leaving existing news.json unchanged.');
    process.exit(fs.existsSync(OUT) ? 0 : 1);
  }

  const all = ok.flat().sort((a, b) => (new Date(b.publishedDate) - new Date(a.publishedDate)) || 0);
  fs.writeFileSync(OUT, JSON.stringify(all, null, 1) + '\n');
  console.log(`Wrote ${all.length} items to news.json`);
})();
