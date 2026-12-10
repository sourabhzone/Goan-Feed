'use strict';

const NEARBY_KM = 10;        // radius used for "Near me" and to pad out quiet towns
const IN_GOA_KM = 40;        // further than this from every town = outside Goa
const MIN_STORIES = 6;       // below this, a town's list also includes nearby towns
const REFRESH_MS = 10 * 60 * 1000;
const STORE_KEY = 'goanfeed.location';

const $ = (sel) => document.querySelector(sel);
const els = {
  town: $('#town'), locate: $('#locate'), refresh: $('#refresh'),
  feed: $('#feed'), status: $('#status'), updated: $('#updated'),
  welcome: $('#welcome'), welcomeLocate: $('#welcomeLocate'), welcomePick: $('#welcomePick'),
  template: $('#storyTemplate')
};

const store = {
  get() { try { return localStorage.getItem(STORE_KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(STORE_KEY, v); } catch { /* private mode */ } }
};

const state = {
  towns: [],
  townByName: new Map(),
  items: [],
  generatedAt: null,
  selection: 'all',   // 'all' | 'near' | a town name
  myTown: null        // nearest town when "near" is active
};

// ---------- geography ----------

function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

function nearestTown(point) {
  let best = null;
  for (const t of state.towns) {
    const d = distanceKm(point, t);
    if (!best || d < best.d) best = { town: t, d };
  }
  return best;
}

const townsAround = (town, km) =>
  state.towns
    .filter((t) => t !== town && distanceKm(town, t) <= km)
    .sort((a, b) => distanceKm(town, a) - distanceKm(town, b));

// ---------- data ----------

async function loadTowns() {
  const res = await fetch('./towns.json');
  state.towns = await res.json();
  state.townByName = new Map(state.towns.map((t) => [t.name, t]));
}

async function loadNews() {
  const res = await fetch(`./news.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`news.json ${res.status}`);
  const data = await res.json();
  state.items = (Array.isArray(data) ? data : data.items || [])
    .map((it) => ({ ...it, time: new Date(it.published || it.publishedDate).getTime() || 0, towns: it.towns || [] }))
    .sort((a, b) => b.time - a.time);
  state.generatedAt = data.generatedAt ? new Date(data.generatedAt) : null;
}

// ---------- selection ----------

function currentTown() {
  if (state.selection === 'near') return state.myTown;
  return state.townByName.get(state.selection) || null;
}

function storiesFor(town) {
  if (!town) return { stories: state.items, extra: [] };
  const exact = state.items.filter((s) => s.towns.includes(town.name));
  const radiusOnly = state.selection === 'near';
  if (!radiusOnly && exact.length >= MIN_STORIES) return { stories: exact, extra: [] };

  const extra = townsAround(town, NEARBY_KM);
  const names = new Set([town.name, ...extra.map((t) => t.name)]);
  const stories = state.items.filter((s) => s.towns.some((n) => names.has(n)));
  const usedExtra = extra.filter((t) => stories.some((s) => s.towns.includes(t.name)));
  return { stories, extra: usedExtra };
}

function choose(selection, { save = true } = {}) {
  state.selection = selection;
  if (save) store.set(selection);
  els.welcome.hidden = true;
  syncSelect();
  render();
}

// ---------- rendering ----------

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function timeAgo(ms) {
  const sec = Math.round((ms - Date.now()) / 1000);
  const units = [['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, s] of units) {
    if (Math.abs(sec) >= s) return rtf.format(Math.round(sec / s), unit);
  }
  return 'just now';
}

function buildSelect() {
  const sel = els.town;
  sel.replaceChildren();
  sel.append(new Option('All of Goa', 'all'));
  const near = new Option('Near me', 'near');
  near.id = 'nearOption';
  sel.append(near);
  for (const region of ['North Goa', 'South Goa']) {
    const group = document.createElement('optgroup');
    group.label = region;
    state.towns
      .filter((t) => t.region === region)
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((t) => group.append(new Option(t.name, t.name)));
    sel.append(group);
  }
}

function syncSelect() {
  const near = document.getElementById('nearOption');
  near.textContent = state.myTown ? `Near me (${state.myTown.name})` : 'Near me';
  near.disabled = !state.myTown;
  els.town.value = state.selection;
  els.locate.classList.toggle('active', state.selection === 'near');
}

function setStatus(text) {
  els.status.textContent = text;
  els.status.hidden = !text;
}

function render() {
  const town = currentTown();
  const { stories, extra } = storiesFor(town);

  const list = (ts) => ts.length > 3
    ? `${ts.slice(0, 3).map((t) => t.name).join(', ')} and ${ts.length - 3} more`
    : ts.map((t) => t.name).join(', ');
  if (state.selection === 'near' && town) {
    setStatus(`Stories from around ${town.name}` + (extra.length ? `, including ${list(extra)}` : ''));
  } else if (town && extra.length) {
    setStatus(`Few stories from ${town.name} lately, so nearby towns are included: ${list(extra)}`);
  } else {
    setStatus('');
  }

  const frag = document.createDocumentFragment();
  for (const s of stories.slice(0, 200)) {
    const li = els.template.content.firstElementChild.cloneNode(true);
    const a = li.querySelector('.story-link');
    a.href = s.url;
    li.querySelector('.source').textContent = s.source || s.sourceName || '';
    const time = li.querySelector('time');
    if (s.time) { time.dateTime = new Date(s.time).toISOString(); time.textContent = timeAgo(s.time); time.title = new Date(s.time).toLocaleString(); }
    li.querySelector('.story-title').textContent = s.title;
    const summary = li.querySelector('.story-summary');
    if (s.summary) summary.textContent = s.summary; else summary.remove();

    const chips = li.querySelector('.story-towns');
    s.towns.slice(0, 4).forEach((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (town && name === town.name ? ' current' : '');
      b.textContent = name;
      b.addEventListener('click', () => { choose(name); window.scrollTo({ top: 0, behavior: 'smooth' }); });
      chips.append(b);
    });
    if (!s.towns.length) chips.remove();
    frag.append(li);
  }
  els.feed.replaceChildren(frag);

  if (!stories.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = state.items.length
      ? `No recent stories from ${town ? town.name : 'this area'}. Try another town or All of Goa.`
      : 'No news yet. The feed updates every 30 minutes, so check back soon.';
    els.feed.append(li);
  }

  els.updated.textContent = state.generatedAt ? `News updated ${timeAgo(state.generatedAt.getTime())}` : '';
}

// ---------- location ----------

function locate({ quiet = false } = {}) {
  if (!('geolocation' in navigator)) {
    if (!quiet) setStatus("This browser can't share your location. Pick a town instead.");
    return;
  }
  els.locate.classList.add('busy');
  if (!quiet) setStatus('Finding your location…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      els.locate.classList.remove('busy');
      const hit = nearestTown({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      if (!hit || hit.d > IN_GOA_KM) {
        state.myTown = null;
        choose('all', { save: false });
        setStatus(`You seem to be outside Goa${hit ? ` (about ${Math.round(hit.d)} km from ${hit.town.name})` : ''}. Showing all of Goa. Pick a town to narrow it down.`);
        return;
      }
      state.myTown = hit.town;
      choose('near');
    },
    (err) => {
      els.locate.classList.remove('busy');
      if (state.selection === 'near') choose('all', { save: false });
      setStatus(err.code === err.PERMISSION_DENIED
        ? 'Location access is off. Allow it in your browser settings, or pick a town.'
        : "Couldn't get your location. Pick a town instead.");
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 }
  );
}

// ---------- startup ----------

async function refresh() {
  els.refresh.classList.add('busy');
  try {
    await loadNews();
    render();
  } catch (e) {
    console.error(e);
    if (!state.items.length) setStatus(navigator.onLine ? "Couldn't load the news. Try again in a moment." : "You're offline. Connect to load the news.");
  } finally {
    els.refresh.classList.remove('busy');
  }
}

async function init() {
  await loadTowns();
  buildSelect();

  const saved = store.get();
  if (saved === 'all' || state.townByName.has(saved)) state.selection = saved;
  syncSelect();

  await refresh();

  if (saved === 'near') {
    locate({ quiet: true });
  } else if (!saved) {
    els.welcome.hidden = false;
  }

  els.town.addEventListener('change', (e) => {
    if (e.target.value === 'near' && !state.myTown) { locate(); return; }
    choose(e.target.value);
  });
  els.locate.addEventListener('click', () => locate());
  els.welcomeLocate.addEventListener('click', () => locate());
  els.welcomePick.addEventListener('click', () => { els.welcome.hidden = true; store.set(state.selection); els.town.focus(); try { els.town.showPicker?.(); } catch { /* not supported */ } });
  els.refresh.addEventListener('click', refresh);

  setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.generatedAt && Date.now() - state.generatedAt > REFRESH_MS) refresh();
  });
}

init().catch((e) => {
  console.error(e);
  setStatus('Something went wrong while starting. Reload the page.');
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
