// --- REQUIRED CONSTANTS ---

const RSS_FEEDS = {
  "Herald Goa": "https://heraldgoa.in/feed/",
  "The Navhind Times": "https://navhindtimes.in/feed/",
  "Gomantak Times": "https://www.gomantaktimes.com/feed/",
  "O Herald O": "https://oheraldo.in/feed/"
};

const LOCATIONS = [
  "Panaji", "Margao", "Vasco", "Mapusa", "Ponda",
  "Calangute", "Candolim", "Anjuna", "Baga", "Vagator",
  "Colva", "Benaulim", "Varca", "Madgaon", "Bicholim",
  "Pernem", "Canacona", "Cuncolim", "Quepem", "Sanguem"
];

const state = {
  allNews: [],
  filteredNews: [],
  locationFilter: '',
  sourceFilter: '',
  refreshInterval: 5, // in minutes
  autoRefresh: true,
  serverAvailable: false, // AI features need server.js (it holds the Gemini key)
  chatHistory: [{ role: "model", parts: [{ text: "Hello! I'm your Gemini-powered AI Travel Assistant for Goa. Ask me anything about local news, weather, or places to visit!" }] }]
};

// Gemini requests go through server.js (/api/gemini) so the API key never reaches the browser.
const API_BASE = location.protocol === 'file:' ? 'http://localhost:3000' : '';
const GEMINI_PROXY_URL = `${API_BASE}/api/gemini`;


// --- GEMINI API UTILITIES ---

/**
 * Calls the Gemini API with exponential backoff.
 * @param {Object} payload The API payload including contents, systemInstruction, and tools.
 * @param {number} retries The current retry count (internal).
 * @returns {Promise<Object>} The parsed JSON response from the API.
 */
async function callGeminiApi(payload, retries = 0) {
    const url = GEMINI_PROXY_URL;
    const maxRetries = 5;

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (response.status === 429 && retries < maxRetries) {
            // Rate limit encountered, retry with exponential backoff
            const delay = Math.pow(2, retries) * 1000 + Math.random() * 1000;
            await new Promise(resolve => setTimeout(resolve, delay));
            return callGeminiApi(payload, retries + 1);
        }

        if (!response.ok) {
            const err = new Error(`API call failed with status: ${response.status}`);
            err.noRetry = response.status >= 400 && response.status < 500;
            throw err;
        }

        return response.json();

    } catch (error) {
        if (retries < maxRetries && !error.noRetry) {
             const delay = Math.pow(2, retries) * 1000 + Math.random() * 1000;
             await new Promise(resolve => setTimeout(resolve, delay));
             return callGeminiApi(payload, retries + 1);
        }
        console.error("Gemini API error:", error);
        throw new Error("Failed to connect to the AI assistant after multiple retries.");
    }
}

/**
 * Extracts the generated text and citation sources from the Gemini response.
 * @param {Object} result The raw JSON response from Gemini.
 * @returns {Object} { text: string, sources: Array<{uri: string, title: string}> }
 */
function extractResponseData(result) {
    const candidate = result.candidates?.[0];
    const text = candidate?.content?.parts?.[0]?.text || "Sorry, I couldn't generate a response.";
    
    let sources = [];
    const groundingMetadata = candidate?.groundingMetadata;
    if (groundingMetadata && groundingMetadata.groundingAttributions) {
        sources = groundingMetadata.groundingAttributions
            .map(attribution => ({
                uri: attribution.web?.uri,
                title: attribution.web?.title,
            }))
            .filter(source => source.uri && source.title);
    }
    return { text, sources };
}


// --- NEWS SUMMARIZATION (FEATURE 1) ---

/**
 * Generates an AI summary for a specific news article and displays it in a modal.
 * @param {string} title The article title.
 * @param {string} summary The article summary/snippet.
 */
async function summarizeArticle(title, summary) {
    const modal = document.getElementById('summaryModal');
    const titleElement = document.getElementById('modalArticleTitle');
    const textElement = document.getElementById('modalSummaryText');
    const loadingElement = document.getElementById('modalLoading');

    titleElement.textContent = title;
    textElement.innerHTML = '';
    loadingElement.classList.remove('hidden'); // show loader
    modal.classList.remove('hidden');         // show modal

    const systemPrompt = "Act as a professional news analyst. Summarize the provided news article title and snippet into a single, concise paragraph (under 80 words) focusing only on the main event and its potential impact.";
    const userQuery = `Article Title: ${title}\nArticle Snippet: ${summary}`;

    const payload = {
        contents: [{ parts: [{ text: userQuery }] }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
    };
    
    try {
        const result = await callGeminiApi(payload);
        const { text } = extractResponseData(result);
        textElement.innerHTML = `<p>${escapeHtml(text)}</p>`;
    } catch (error) {
        console.error('Summarization failed:', error);
        textElement.innerHTML = '<p class="error">Error generating summary. Please check console for details.</p>';
    } finally {
        loadingElement.classList.add('hidden'); // hide loader
    }
}


// --- CHATBOT LOGIC (FEATURE 2) ---

/**
 * Sends the user message to the Gemini API with search grounding.
 * @param {string} text The user's message.
 */
async function handleUserMessage(text) {
    addMessage(text, true); 

    const thinkingMessageDiv = addMessage('AI is thinking...', false);
    
    // Add new user message to history
    state.chatHistory.push({ role: "user", parts: [{ text: text }] });
    
    const systemPrompt = "You are a helpful, friendly, and knowledgeable AI Travel Assistant focused on Goa, India. Provide concise, helpful responses and reference current news if relevant. Use Google Search grounding for up-to-date information.";
    
    const payload = {
        contents: state.chatHistory,
        tools: [{ "google_search": {} }],
        systemInstruction: { parts: [{ text: systemPrompt }] },
    };
    
    try {
        const result = await callGeminiApi(payload);
        const { text: responseText, sources } = extractResponseData(result);
        
        // Update history with AI response
        state.chatHistory.push({ role: "model", parts: [{ text: responseText }] });
        
        // Render response
        let aiHtml = responseText.replace(/\n/g, '<br>');
        
        if (sources.length > 0) {
            aiHtml += '<div class="citation">Sources: ';
            sources.slice(0, 3).forEach((source, index) => {
                aiHtml += `<a href="${source.uri}" target="_blank">${source.title}</a>${index < sources.length - 1 ? ' | ' : ''}`;
            });
            aiHtml += '</div>';
        }

        thinkingMessageDiv.innerHTML = aiHtml;
        thinkingMessageDiv.classList.remove('ai-message');
        thinkingMessageDiv.classList.add('ai-message');
        
    } catch (error) {
        console.error('Chatbot API error:', error);
        const errorMsg = 'Sorry, the AI assistant is currently unavailable. Please check your connection or try again later.';
        thinkingMessageDiv.textContent = errorMsg;
    } finally {
        const chatMessages = document.getElementById('chatMessages');
        if (chatMessages) chatMessages.scrollTop = chatMessages.scrollHeight; // Auto-scroll
    }
}

/**
 * Adds a message element to the chat window.
 * @param {string} text The message text.
 * @param {boolean} isUser True if the message is from the user.
 * @returns {HTMLElement} The created message div.
 */
function addMessage(text, isUser) {
    const chatMessages = document.getElementById('chatMessages');
    const msgDiv = document.createElement('div');
    msgDiv.classList.add('chat-message', isUser ? 'user-message' : 'ai-message');
    msgDiv.textContent = text;
    chatMessages.appendChild(msgDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight; // Auto-scroll
    return msgDiv;
}


// --- UTILITY FUNCTIONS ---

function parseDate(dateStr) {
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d; // invalid dates made formatDate() throw
}

function formatDate(date) {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent || div.innerText || '';
}

function extractLocation(text) {
  return LOCATIONS.filter(location => {
    const pattern = new RegExp('\\b' + location + '\\b', 'i');
    return pattern.test(text);
  });
}


// --- NEWS FETCHING, FILTERING, AND RENDERING ---

// GitHub Pages (or any static host) has no server, so news comes from news.json,
// which a scheduled GitHub Action refreshes. With server.js, use the live API.
const IS_STATIC_HOST = location.hostname.endsWith('github.io');

async function loadNewsItems() {
  if (!IS_STATIC_HOST) {
    try {
      const res = await fetch(`${API_BASE}/api/news`);
      if (res.ok) {
        state.serverAvailable = true;
        return await res.json();
      }
    } catch (e) {
      console.warn('Live API unavailable, falling back to news.json', e);
    }
  }
  state.serverAvailable = false;
  const res = await fetch(`./news.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`news.json error ${res.status}`);
  return res.json();
}

async function fetchNews() {
  try {
    // Same origin when served by server.js; fall back to localhost:3000
    // when index.html is opened directly from disk.
    const items = await loadNewsItems();

    const allItems = (items || []).map(item => {
      const summaryText = cleanHtml(item.summary || 'No summary available');
      return {
        title: item.title || '',
        summary: summaryText.substring(0, 200) + (summaryText.length > 200 ? '...' : ''),
        url: item.url || '',
        sourceName: item.sourceName || '',
        publishedDate: parseDate(item.publishedDate || item.pubDate || Date.now()),
        locations: extractLocation((item.title || '') + ' ' + summaryText),
      };
    });

    allItems.sort((a, b) => b.publishedDate - a.publishedDate);
    return allItems;
  } catch (error) {
    console.error('fetchNews error:', error);
    return [];
  }
}

function applyFilters() {
  let news = state.allNews;
  
  if (state.locationFilter) {
    news = news.filter(item => item.locations.some(loc => loc.toLowerCase() === state.locationFilter.toLowerCase()));
  }

  if (state.sourceFilter) {
    news = news.filter(item => item.sourceName === state.sourceFilter);
  }

  state.filteredNews = news;
  displayNews(state.filteredNews);
}

async function refreshNews() {
  const timelineContainer = document.getElementById('news-timeline');
  const refreshButton = document.getElementById('refreshButton');
  
  timelineContainer.innerHTML = '<p class="loading-message">Fetching and sorting news...</p>';
  refreshButton.disabled = true;
  
  try {
    state.allNews = await fetchNews();
    applyFilters();
    document.getElementById('chatIcon')?.classList.toggle('hidden', !state.serverAvailable);
    console.log('News refreshed successfully.', state.allNews.length, 'items loaded.');
  } catch (error) {
    console.error('Failed to refresh news:', error);
    timelineContainer.innerHTML = '<p class="loading-message error">Error loading news. Please try again.</p>';
  } finally {
    refreshButton.disabled = false;
  }
}

/**
 * Renders the given news items to the HTML timeline container.
 * @param {Array<Object>} newsItems 
 */
function displayNews(newsItems) {
  const timelineContainer = document.getElementById('news-timeline');
  timelineContainer.innerHTML = ''; 

  if (newsItems.length === 0) {
    timelineContainer.innerHTML = '<p class="loading-message">No news articles match the current filters.</p>';
    return;
  }

  newsItems.forEach(item => {
    // We use a regular div and a separate link for the main content to allow the summary button to be included
    const article = document.createElement('div');
    article.classList.add('news-article');

    const formattedDate = formatDate(item.publishedDate);

    // Create a container for the linkable content
    const linkContent = document.createElement('a');
    linkContent.href = item.url;
    linkContent.target = '_blank';
    linkContent.style.textDecoration = 'none'; // Clear default link underline
    linkContent.style.color = 'inherit';
    linkContent.style.display = 'contents'; // Allows internal elements to flow correctly

    const locationsHtml = item.locations.length > 0 
      ? `<span class="article-location">${escapeHtml(item.locations.join(', '))}</span>`
      : '';

    linkContent.innerHTML = `
      <div class="article-header">
        <span class="article-source">${escapeHtml(item.sourceName)}</span>
        ${locationsHtml}
        <span class="article-date">${formattedDate}</span>
      </div>
      <h2 class="article-title">${escapeHtml(item.title)}</h2>
      <p class="article-summary">${escapeHtml(item.summary)}</p>
    `;
    
    // Add linkable content to the article div
    article.appendChild(linkContent);

    // Create the AI Summarize button
    const summarizeBtn = document.createElement('button');
    summarizeBtn.classList.add('summarize-button');
    summarizeBtn.textContent = '✨ Summarize';
    summarizeBtn.addEventListener('click', (e) => {
        e.stopPropagation(); // Prevent the article link from firing
        e.preventDefault();  // Prevent default action
        summarizeArticle(item.title, item.summary);
    });

    if (state.serverAvailable) article.appendChild(summarizeBtn);
    timelineContainer.appendChild(article);
  });
}

function populateFilters() {
  const locationFilter = document.getElementById('locationFilter');
  const sourceFilter = document.getElementById('sourceFilter');
  LOCATIONS.sort().forEach(loc => {
    const option = document.createElement('option');
    option.value = loc;
    option.textContent = loc;
    locationFilter.appendChild(option);
  });

  // FIX: Use the correct constant name (RSS_FEEDS)
  Object.keys(RSS_FEEDS).sort().forEach(source => {
    const option = document.createElement('option');
    option.value = source;
    option.textContent = source;
    sourceFilter.appendChild(option);
  });
}

// --- EVENT LISTENERS AND INITIALIZATION ---

document.addEventListener('DOMContentLoaded', () => {
  populateFilters();

  // --- Filter and Refresh Listeners ---
  document.getElementById('locationFilter').addEventListener('change', (e) => {
    state.locationFilter = e.target.value;
    applyFilters();
  });

  document.getElementById('sourceFilter').addEventListener('change', (e) => {
    state.sourceFilter = e.target.value;
    applyFilters();
  });

  document.getElementById('refreshInterval').addEventListener('change', (e) => {
    state.refreshInterval = parseInt(e.target.value);
    // Restart interval with new duration
    clearInterval(window.refreshTimer);
    window.refreshTimer = setInterval(() => {
      if (state.autoRefresh) {
        refreshNews();
      }
    }, state.refreshInterval * 60 * 1000);
    console.log(`Auto-refresh set to ${state.refreshInterval} minutes.`);
  });

  document.getElementById('refreshButton').addEventListener('click', refreshNews);
  
  // --- Summary Modal Close Listener ---
  document.getElementById('closeSummaryModal').addEventListener('click', () => {
      document.getElementById('summaryModal').classList.add('hidden');
  });
  window.addEventListener('click', (event) => {
      if (event.target === document.getElementById('summaryModal')) {
          document.getElementById('summaryModal').classList.add('hidden');
      }
  });


  // --- Menu Toggle Listener (for mobile responsiveness) ---
  const menuToggle = document.getElementById('menuToggle');
  const sideMenu = document.getElementById('sideMenu');
  if (menuToggle && sideMenu) {
      menuToggle.addEventListener('click', () => {
          sideMenu.classList.toggle('active');
      });
      document.body.addEventListener('click', (e) => {
          if (sideMenu.classList.contains('active') && !sideMenu.contains(e.target) && !menuToggle.contains(e.target)) {
              sideMenu.classList.remove('active');
          }
      });
  }


  // --- Chatbot Functionality (Gemini Integration) ---
  const chatIcon = document.getElementById('chatIcon');
  const chatbot = document.getElementById('chatbot');
  const toggleChat = document.getElementById('toggleChat');
  const chatForm = document.getElementById('chatForm');

  // The chat icon is commented out in index.html, so guard against missing
  // elements instead of crashing (the crash stopped the news feed from loading).
  if (chatIcon && chatbot) {
    chatIcon.addEventListener('click', () => {
      chatbot.classList.remove('hidden');
      chatIcon.classList.add('hidden');
      document.getElementById('chatInput')?.focus();
    });
  }

  if (toggleChat && chatbot) {
    toggleChat.addEventListener('click', () => {
      chatbot.classList.add('hidden');
      chatIcon?.classList.remove('hidden');
    });
  }
  
  // Display initial AI welcome message
  state.chatHistory.forEach(msg => {
      addMessage(msg.parts[0].text, msg.role === 'user');
  });

  if (chatForm) chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const chatInput = document.getElementById('chatInput');
    const text = chatInput.value.trim();
    if (text) {
      handleUserMessage(text);
      chatInput.value = '';
    }
  });


  // --- INITIAL LOAD AND AUTO-REFRESH START ---
  refreshNews();
  
  // Set up the global timer for the first time
  window.refreshTimer = setInterval(() => {
    if (state.autoRefresh) {
      refreshNews();
    }
  }, state.refreshInterval * 60 * 1000);
});
