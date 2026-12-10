const express = require('express');
const Parser = require('rss-parser');
const cors = require('cors');
const path = require('path');

const RSS_FEEDS = {
  "Herald Goa": "https://heraldgoa.in/feed/",
  "The Navhind Times": "https://navhindtimes.in/feed/",
  "Gomantak Times": "https://www.gomantaktimes.com/feed/",
  "O Herald O": "https://oheraldo.in/feed/"
};

// Configure parser with timeout
const parser = new Parser({
  timeout: 10000,
  headers: {
    'User-Agent': 'RSS Feed Reader'
  }
});

const app = express();

// Configure CORS properly
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type']
}));
// optional: serve static files if you want this server to serve the frontend
app.use(express.static(path.join(__dirname, '/')));

// Sanitize text by removing HTML and trimming
const sanitizeText = (text) => {
  return (text || '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .trim()
    .substring(0, 500); // Limit length
};

app.get('/api/news', async (req, res) => {
  try {
    const feedPromises = Object.entries(RSS_FEEDS).map(async ([sourceName, url]) => {
      try {
        if (!url || !url.startsWith('http')) {
          throw new Error('Invalid URL');
        }

        const feed = await parser.parseURL(url);
        return (feed.items || []).map(item => ({
          title: sanitizeText(item.title),
          summary: sanitizeText(item.contentSnippet || item.description),
          url: item.link || '',
          sourceName,
          publishedDate: item.isoDate || item.pubDate || new Date().toISOString()
        }));
      } catch (e) {
        console.error(`Error fetching feed ${sourceName}:`, e.message || e);
        return [];
      }
    });

    const all = (await Promise.all(feedPromises)).flat();
    
    // Validate dates before sorting
    all.sort((a, b) => {
      const dateA = new Date(a.publishedDate);
      const dateB = new Date(b.publishedDate);
      return isNaN(dateA.getTime()) || isNaN(dateB.getTime()) 
        ? 0 
        : dateB.getTime() - dateA.getTime();
    });

    res.json(all);
  } catch (err) {
    console.error('Server error:', err);
    res.status(500).json({ 
      error: 'Failed to fetch feeds',
      message: process.env.NODE_ENV === 'development' ? err.message : undefined 
    });
  }
});

// --- Gemini proxy: keeps GEMINI_API_KEY on the server ---
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

app.post('/api/gemini', express.json({ limit: '200kb' }), async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not set on the server' });
  }

  const { contents, systemInstruction, tools } = req.body || {};
  if (!Array.isArray(contents) || contents.length === 0) {
    return res.status(400).json({ error: 'contents is required' });
  }

  // Only forward the fields the frontend uses.
  const payload = { contents: contents.slice(-30) };
  if (systemInstruction) payload.systemInstruction = systemInstruction;
  if (Array.isArray(tools)) {
    payload.tools = tools.filter(t => t && typeof t === 'object' && 'google_search' in t);
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
    const upstream = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error('Gemini error:', upstream.status, data?.error?.message);
    }
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('Gemini proxy error:', err);
    res.status(502).json({ error: 'Failed to reach Gemini' });
  }
});

// Add error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ 
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined 
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`RSS API server running at http://localhost:${PORT}`));