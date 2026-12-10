// Collects Goa news and writes news.json, tagging each story with the towns it mentions.
// Runs on a schedule in .github/workflows/update-news.yml, or locally: npm run fetch-news
//
// Sources:
//  1. Goa news outlets' own RSS feeds (whole-state news, tagged by town mentions)
//  2. A Google News search per town, so smaller towns still get coverage
const fs = require('fs');
const path = require('path');
const Parser = require('rss-parser');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'news.json');
const TOWNS = require('../towns.json');

const OUTLET_FEEDS = {
  'Herald Goa': 'https://heraldgoa.in/feed/',
  'The Navhind Times': 'https://navhindtimes.in/feed/',
  'Gomantak Times': 'https://www.gomantaktimes.com/feed/',
  'O Herald O': 'https://oheraldo.in/feed/'
};

const MAX_AGE_DAYS = 14;   // drop stories older than this
const PER_TOWN = 20;       // max Google News stories kept per town per run
const MAX_ITEMS = 1000;    // cap on news.json size
const CONCURRENCY = 4;
const REQUEST_TIMEOUT_MS = 20000;   // hard limit per feed, including a slow body
const TOTAL_BUDGET_MS = 4 * 60000;  // stop starting new feeds after this

const parser = new Parser({ customFields: { item: [['source', 'source']] } });

// Download with a hard deadline (rss-parser's own timeout only covers idle sockets,
// so a slow server could hang the whole job), then parse the text.
async function getFeed(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error(`timed out after ${REQUEST_TIMEOUT_MS / 1000}s`)), REQUEST_TIMEOUT_MS);
  try {
    return await download(url, ctrl.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function download(url, signal) {
  const res = await fetch(url, {
    signal,
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 GoanFeed/2.0',
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 2000))) throw new Error('not an RSS feed');
  return parser.parseString(text);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function clean(text, max = 400) {
  return String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TOWN_PATTERNS = TOWNS.map((t) => ({
  name: t.name,
  re: new RegExp(`\\b(${[t.name, ...t.aliases].map(escapeRe).join('|')})\\b`, 'i')
}));
const tagTowns = (text) => TOWN_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.name);

const keyOf = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 90);
const toISO = (d) => {
  const t = new Date(d);
  return isNaN(t) ? new Date().toISOString() : t.toISOString();
};

async function pool(tasks, n) {
  const results = new Array(tasks.length).fill([]);
  const started = Date.now();
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < tasks.length && Date.now() - started < TOTAL_BUDGET_MS) {
      const idx = i++;
      results[idx] = await tasks[idx]();
    }
  }));
  return results;
}

async function fetchOutlet(source, url) {
  const feed = await getFeed(url);
  return (feed.items || []).map((item) => {
    const title = clean(item.title, 300);
    const summary = clean(item.contentSnippet || item.description);
    return {
      title,
      summary,
      url: item.link || '',
      source,
      published: toISO(item.isoDate || item.pubDate),
      towns: tagTowns(`${title} ${summary}`)
    };
  });
}

async function fetchTown(town) {
  const q = `"${town.name}" Goa when:7d`;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const feed = await getFeed(url);
  return (feed.items || []).slice(0, PER_TOWN).map((item) => {
    let title = clean(item.title, 300);
    let source = typeof item.source === 'string' ? item.source : item.source?._ || '';
    // Google News titles end with " - Source Name"
    const dash = title.lastIndexOf(' - ');
    if (dash > 0) {
      if (!source) source = title.slice(dash + 3);
      title = title.slice(0, dash);
    }
    const towns = new Set(tagTowns(title));
    towns.add(town.name);
    return {
      title,
      summary: '',
      url: item.link || '',
      source: clean(source, 80) || 'Google News',
      published: toISO(item.isoDate || item.pubDate),
      towns: [...towns]
    };
  });
}

(async () => {
  const report = {};
  const tasks = [
    ...Object.entries(OUTLET_FEEDS).map(([name, url]) => async () => {
      try { const r = await fetchOutlet(name, url); report[name] = r.length; return r; }
      catch (e) { report[name] = `failed: ${e.message || e}`; return []; }
    }),
    ...TOWNS.map((town) => async () => {
      try { const r = await fetchTown(town); report[`Google News: ${town.name}`] = r.length; return r; }
      catch (e) { report[`Google News: ${town.name}`] = `failed: ${e.message || e}`; return []; }
    })
  ];
  const fresh = (await pool(tasks, CONCURRENCY)).flat();
  console.table(report);

  // Merge with the previous file so quieter towns keep their recent stories.
  let previous = [];
  try { previous = JSON.parse(fs.readFileSync(OUT, 'utf8')).items || []; } catch { /* first run */ }

  if (fresh.length === 0 && previous.length > 0) {
    console.error('Every source failed; keeping the existing news.json.');
    return;
  }

  const cutoff = Date.now() - MAX_AGE_DAYS * 864e5;
  const byKey = new Map();
  for (const item of [...fresh, ...previous]) {
    if (!item.title || !item.url) continue;
    if (new Date(item.published).getTime() < cutoff) continue;
    const key = keyOf(item.title);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...item, towns: [...new Set(item.towns)] });
    } else {
      existing.towns = [...new Set([...existing.towns, ...item.towns])];
      if (!existing.summary && item.summary) existing.summary = item.summary;
    }
  }

  const items = [...byKey.values()]
    .sort((a, b) => new Date(b.published) - new Date(a.published))
    .slice(0, MAX_ITEMS);

  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), items }) + '\n');
  console.log(`Wrote ${items.length} stories (${fresh.length} fetched this run).`);
})().then(() => process.exit(0)).catch((e) => {
  console.error(e);
  process.exit(1);
});
