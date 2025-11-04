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
  methods: ['GET'],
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