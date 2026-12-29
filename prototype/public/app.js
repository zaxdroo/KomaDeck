import { mountCustomPlayer } from './player.js';

const DEFAULT_SETTINGS = {
  theme: 'obsidian',
  posterMode: 'color',
  density: 'comfortable',
  filmGrain: false,
  defaultAudio: 'sub',
  defaultQuality: '720',
  defaultSpeed: 1,
  autoPlayNext: true,
  autoSkipIntro: false,
  autoSkipOutro: false,
  subtitlesOn: true,
  preferredSubLabel: '',
  subtitleSize: 'md',
  subtitleBg: 'subtle',
  playerVolume: 1,
  playerMuted: false,
  sandboxIframe: true,
  showContinue: true,
  showFavorites: true,
  showSchedule: true,
  showNews: true,
  showTraceDock: false,
};

const EP_CHUNK = 50;
const SESSION_KEY = 'komadeck_entered';
const ROUTE_HASH_KEY = 'komadeck_route_hash';
const PREV_HASH_KEY = 'komadeck_prev_hash';

const state = {
  view: 'discover',
  home: null,
  spotlightIndex: 0,
  spotlightTimer: null,
  airingPage: 1,
  popularPage: 1,
  moviesPage: 1,
  airingItems: [],
  popularItems: [],
  moviesItems: [],
  scheduleData: null,
  scheduleDay: null,
  newsPage: 1,
  genres: [],
  filterGenres: new Set(),
  currentAnime: null,
  episodes: [],
  currentEpisode: null,
  epViewMode: 'grid', // 'grid' | 'list'
  epChunkIndex: 0,
  resumeTime: null,
  charsPage: 1,
  audioType: 'sub',
  servers: [],
  currentServer: null,
  currentMode: null,
  playerInstance: null,
  hls: null,
  extracted: null,
  activeProfileId: 'default',
  profiles: [],
  badges: [],
  avatars: [],
  welcomeSeries: 'All',
  profileSeries: 'All',
  followingFilter: 'all',
  welcomeIcon: 'avatars/luffy.jpg',
  draftAvatarBadge: null,
  draftProfileBadges: [],
  draftBannerUrl: null,
  libraryTab: 'continue',
  downloads: [],
  downloadsPollTimer: null,
  traces: [],
  activeTraceId: null,
  lastProgressSent: 0,
  nextAirInterval: null,
  watchSeq: 0,
  jwCatalogSeq: 0,
  searchSeq: 0,
  filterSeq: 0,
  newsSeq: 0,
  charsSeq: 0,
  nextAirSeq: 0,
  richMetaSeq: 0,
  algoMode: 'balanced', // 'balanced' | 'rated' | 'discovery' | 'fresh'
  castFilter: 'all', // 'all' | 'cast' | 'crew'
  castExpanded: false,
  currentRichMeta: null,
  lastSearchQuery: '',
  internalHistoryDepth: 0,
  routeStack: [],
  suppressRouteSync: false,
  searchMode: 'all', // 'all' | 'anime' | 'jw'
  jwCountry: 'US',
  jwType: 'ALL',
  jwProvider: '',
  jwQuery: '',
  jwHomeItems: [],
  jwItems: [],
  jwProviders: [],
  jwLoaded: false,
};

const prefetchedUrls = new Set();
let seekHudTimer = null;
let toastTimer = null;

const $ = id => document.getElementById(id);

const els = {
  filmGrainOverlay: $('filmGrainOverlay'),
  themeColorMeta: $('themeColorMeta'),
  mobileNav: $('mobileNav'),
  mobileDownloadsCount: $('mobileDownloadsCount'),
  mobileNavAvatar: $('mobileNavAvatar'),
  welcomeGate: $('welcomeGate'),
  welcomeMarqueeA: $('welcomeMarqueeA'),
  welcomeMarqueeB: $('welcomeMarqueeB'),
  welcomePickerPanel: $('welcomePickerPanel'),
  welcomeProfilesRow: $('welcomeProfilesRow'),
  welcomeGuestBtn: $('welcomeGuestBtn'),
  welcomeCreateForm: $('welcomeCreateForm'),
  welcomePreviewWrap: $('welcomePreviewWrap'),
  welcomePreviewImg: $('welcomePreviewImg'),
  welcomePreviewName: $('welcomePreviewName'),
  welcomePreviewChar: $('welcomePreviewChar'),
  welcomeNameInput: $('welcomeNameInput'),
  welcomeHandleInput: $('welcomeHandleInput'),
  welcomeSeriesFilter: $('welcomeSeriesFilter'),
  welcomeIconPicker: $('welcomeIconPicker'),
  welcomeBackBtn: $('welcomeBackBtn'),
  brandBtn: $('brandBtn'),
  sideRail: $('sideRail'),
  railSearchBtn: $('railSearchBtn'),
  railScheduleBtn: $('railScheduleBtn'),
  railMoviesBtn: $('railMoviesBtn'),
  mobileBrandBtn: $('mobileBrandBtn'),
  mobileSearchBtn: $('mobileSearchBtn'),
  searchOverlay: $('searchOverlay'),
  closeSearchBtn: $('closeSearchBtn'),
  searchModeAll: $('searchModeAll'),
  searchModeAnime: $('searchModeAnime'),
  searchModeJw: $('searchModeJw'),
  searchModeHint: $('searchModeHint'),
  searchQuickGenres: $('searchQuickGenres'),
  searchForm: $('searchForm'),
  searchInput: $('searchInput'),
  suggestionsPanel: $('suggestionsPanel'),
  navDiscover: $('navDiscover'),
  navBrowse: $('navBrowse'),
  navLibrary: $('navLibrary'),
  navDownloads: $('navDownloads'),
  downloadsNavCount: $('downloadsNavCount'),
  navProfile: $('navProfile'),
  headerAvatar: $('headerAvatar'),
  headerProfileName: $('headerProfileName'),
  globalAlert: $('globalAlert'),
  discoverView: $('discoverView'),
  cinemaView: $('cinemaView'),
  browseView: $('browseView'),
  watchView: $('watchView'),
  libraryView: $('libraryView'),
  downloadsView: $('downloadsView'),
  profileView: $('profileView'),
  jwHomeSection: $('jwHomeSection'),
  jwHomeRow: $('jwHomeRow'),
  jwHeroSection: $('jwHeroSection'),
  jwSearchForm: $('jwSearchForm'),
  jwSearchInput: $('jwSearchInput'),
  jwClearSearchBtn: $('jwClearSearchBtn'),
  jwTypeToggle: $('jwTypeToggle'),
  jwCountrySelect: $('jwCountrySelect'),
  jwProviderBar: $('jwProviderBar'),
  jwGridTitle: $('jwGridTitle'),
  jwGridMeta: $('jwGridMeta'),
  jwGrid: $('jwGrid'),
  jwLoadMoreBtn: $('jwLoadMoreBtn'),
  heroSection: $('heroSection'),
  searchResultsSection: $('searchResultsSection'),
  searchResultsTitle: $('searchResultsTitle'),
  searchResultsMeta: $('searchResultsMeta'),
  searchResultsGrid: $('searchResultsGrid'),
  searchPagination: $('searchPagination'),
  clearSearchBtn: $('clearSearchBtn'),
  continueSection: $('continueSection'),
  continueRow: $('continueRow'),
  favoritesSection: $('favoritesSection'),
  favoritesRow: $('favoritesRow'),
  forYouSection: $('forYouSection'),
  forYouMeta: $('forYouMeta'),
  forYouRow: $('forYouRow'),
  algoToggleBtn: $('algoToggleBtn'),
  algoPanel: $('algoPanel'),
  algoModes: $('algoModes'),
  algoSignalSummary: $('algoSignalSummary'),
  algoGenresBars: $('algoGenresBars'),
  trendingSection: $('trendingSection'),
  trendingRow: $('trendingRow'),
  randomBtn: $('randomBtn'),
  airingGrid: $('airingGrid'),
  loadMoreAiringBtn: $('loadMoreAiringBtn'),
  updatedSection: $('updatedSection'),
  updatedRow: $('updatedRow'),
  popularGrid: $('popularGrid'),
  loadMorePopularBtn: $('loadMorePopularBtn'),
  moviesGrid: $('moviesGrid'),
  loadMoreMoviesBtn: $('loadMoreMoviesBtn'),
  scheduleSection: $('scheduleSection'),
  scheduleDayTabs: $('scheduleDayTabs'),
  scheduleList: $('scheduleList'),
  newsSection: $('newsSection'),
  newsPrevBtn: $('newsPrevBtn'),
  newsNextBtn: $('newsNextBtn'),
  newsPageLabel: $('newsPageLabel'),
  newsGrid: $('newsGrid'),
  browseMeta: $('browseMeta'),
  filterForm: $('filterForm'),
  filterType: $('filterType'),
  filterStatus: $('filterStatus'),
  filterLanguage: $('filterLanguage'),
  filterSort: $('filterSort'),
  filterGenres: $('filterGenres'),
  resetFiltersBtn: $('resetFiltersBtn'),
  browseGrid: $('browseGrid'),
  browsePagination: $('browsePagination'),
  backHomeBtn: $('backHomeBtn'),
  watchHeaderTitle: $('watchHeaderTitle'),
  watchSeasonPill: $('watchSeasonPill'),
  watchHeaderAlt: $('watchHeaderAlt'),
  watchHeaderEp: $('watchHeaderEp'),
  watchSeasonSelectWrap: $('watchSeasonSelectWrap'),
  watchSeasonSelect: $('watchSeasonSelect'),
  watchSeasonsBar: $('watchSeasonsBar'),
  watchSeasonsLabel: $('watchSeasonsLabel'),
  watchSeasonsCurrent: $('watchSeasonsCurrent'),
  watchSeasonsStrip: $('watchSeasonsStrip'),
  playerFrameWrap: $('playerFrameWrap'),
  prevEpBtn: $('prevEpBtn'),
  nextEpBtn: $('nextEpBtn'),
  audioSubBtn: $('audioSubBtn'),
  audioDubBtn: $('audioDubBtn'),
  qualitySelect: $('qualitySelect'),
  captionSelect: $('captionSelect'),
  serverSelect: $('serverSelect'),
  watchFavBtn: $('watchFavBtn'),
  watchFavLabel: $('watchFavLabel'),
  downloadEpBtn: $('downloadEpBtn'),
  episodeHeading: $('episodeHeading'),
  epViewGridBtn: $('epViewGridBtn'),
  epViewListBtn: $('epViewListBtn'),
  epJumpForm: $('epJumpForm'),
  epJumpInput: $('epJumpInput'),
  epRangeBar: $('epRangeBar'),
  episodeList: $('episodeList'),
  detailSheet: $('detailSheet'),
  animeDetailCard: $('animeDetailCard'),
  nextAirBlock: $('nextAirBlock'),
  nextAirText: $('nextAirText'),
  nextAirCountdown: $('nextAirCountdown'),
  seasonsBlock: $('seasonsBlock'),
  seasonsGrid: $('seasonsGrid'),
  charactersBlock: $('charactersBlock'),
  charactersHeading: $('charactersHeading'),
  castFilterTabs: $('castFilterTabs'),
  charactersGrid: $('charactersGrid'),
  castMoreWrap: $('castMoreWrap'),
  castExpandBtn: $('castExpandBtn'),
  trailersBlock: $('trailersBlock'),
  trailersGrid: $('trailersGrid'),
  charsPrevBtn: $('charsPrevBtn'),
  charsNextBtn: $('charsNextBtn'),
  charsPageLabel: $('charsPageLabel'),
  relatedBlock: $('relatedBlock'),
  relatedGrid: $('relatedGrid'),
  recommendedBlock: $('recommendedBlock'),
  recommendedGrid: $('recommendedGrid'),
  libraryTabs: $('libraryTabs'),
  libraryContent: $('libraryContent'),
  clearHistoryBtn: $('clearHistoryBtn'),
  downloadsList: $('downloadsList'),
  signOutBtn: $('signOutBtn'),
  activeProfileCard: $('activeProfileCard'),
  profileSwitcherList: $('profileSwitcherList'),
  newProfileBtn: $('newProfileBtn'),
  deleteProfileBtn: $('deleteProfileBtn'),
  profileEditForm: $('profileEditForm'),
  profNameInput: $('profNameInput'),
  profHandleInput: $('profHandleInput'),
  profTitleTagInput: $('profTitleTagInput'),
  profGenreInput: $('profGenreInput'),
  profLocationInput: $('profLocationInput'),
  profAccentInput: $('profAccentInput'),
  profBioInput: $('profBioInput'),
  profQuoteInput: $('profQuoteInput'),
  bannerPickerGrid: $('bannerPickerGrid'),
  profileSeriesFilter: $('profileSeriesFilter'),
  profileFollowingList: $('profileFollowingList'),
  avatarStampPicker: $('avatarStampPicker'),
  profileStampsPicker: $('profileStampsPicker'),
  profileSaveNote: $('profileSaveNote'),
  resetSettingsBtn: $('resetSettingsBtn'),
  exportProfileBtn: $('exportProfileBtn'),
  importProfileInput: $('importProfileInput'),
  modalBackdrop: $('modalBackdrop'),
  modalTitle: $('modalTitle'),
  modalCloseBtn: $('modalCloseBtn'),
  modalBody: $('modalBody'),
  toast: $('toast'),
  traceDock: $('traceDock'),
  traceToggle: $('traceToggle'),
  traceLatest: $('traceLatest'),
  traceCount: $('traceCount'),
  traceBody: $('traceBody'),
  traceList: $('traceList'),
  traceDetailTitle: $('traceDetailTitle'),
  traceJson: $('traceJson'),
  copyTraceJsonBtn: $('copyTraceJsonBtn'),
};

const PLACEHOLDER_SVG = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 120"><rect width="80" height="120" fill="#18181b"/><rect x="26" y="42" width="28" height="36" fill="none" stroke="#52525b" stroke-width="2"/></svg>'
)}`;

function activeProfile() {
  return state.profiles.find(p => p.id === state.activeProfileId) || state.profiles[0] || null;
}

function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(activeProfile()?.settings || {}) };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
  } catch {
    return '';
  }
  return '';
}

function isDirectExtractable(server) {
  return Boolean(server?.iframe && server.iframe.includes('novuscloud.buzz'));
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function stripHtml(raw) {
  if (!raw) return '';
  const doc = new DOMParser().parseFromString(String(raw), 'text/html');
  return (doc.body.textContent || '')
    .replace(/~!([\s\S]*?)!~/g, '[spoiler]')
    .replace(/\s+/g, ' ')
    .trim();
}

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2200);
}

function showAlert(msg) {
  els.globalAlert.hidden = !msg;
  els.globalAlert.textContent = msg || '';
}

function imgWithFallback(src, className, alt = '', opts = {}) {
  const img = el('img', className);
  const safe = safeUrl(src);
  if (!safe) {
    img.src = PLACEHOLDER_SVG;
    img.alt = alt;
    return img;
  }
  const canProxy =
    safe.includes('zanix.tr') ||
    safe.includes('animenewsnetwork.com') ||
    safe.includes('images.justwatch.com');
  const proxySrc = `/proxy/image?url=${encodeURIComponent(safe)}`;
  img.referrerPolicy = 'no-referrer';
  img.src = opts.forceProxy && canProxy ? proxySrc : safe;
  img.alt = alt;
  img.loading = opts.eager ? 'eager' : 'lazy';
  let triedProxy = Boolean(opts.forceProxy && canProxy);
  let triedDirect = !triedProxy;
  img.addEventListener('error', () => {
    if (!triedProxy && canProxy) {
      triedProxy = true;
      img.src = proxySrc;
    } else if (!triedDirect) {
      triedDirect = true;
      img.src = safe;
    } else {
      img.src = PLACEHOLDER_SVG;
    }
  });
  return img;
}

function newsHref(raw) {
  if (!raw || typeof raw !== 'string') return '';
  if (/^https?:\/\//i.test(raw)) return safeUrl(raw);
  if (raw.startsWith('/')) return safeUrl(`https://zanix.tr${raw}`);
  return '';
}

function extractSeasonTag(title, type) {
  const t = String(title || '');
  const sMatch = t.match(/\b(Season\s+\d+|Part\s+\d+|Final Season(?:\s+Part\s+\d+)?|S\d+|2nd Season|3rd Season|4th Season)\b/i);
  if (sMatch) return sMatch[1];
  if (/\b(?:The\s+Movie|Movie)\b/i.test(t) || String(type || '').toUpperCase() === 'MOVIE') return 'Movie';
  if (/\bOVA\b/i.test(t) || String(type || '').toUpperCase() === 'OVA') return 'OVA';
  if (/\bSpecials?\b/i.test(t) || String(type || '').toUpperCase() === 'SPECIAL') return 'Special';
  if (/\bArc\b/i.test(t)) {
    const arc = t.split(/[:\-]/).pop()?.trim();
    if (arc && arc.length <= 28) return arc;
  }
  return '';
}

function franchiseStem(title) {
  return String(title || '')
    .toLowerCase()
    .split(':')[0]
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 2)
    .join(' ');
}

function buildSeasonList(anime) {
  if (!anime) return [];
  const map = new Map();
  const baseStem = franchiseStem(anime.title);

  (anime.moreSeasons || []).forEach(s => {
    if (!s?.id) return;
    map.set(s.id, {
      id: s.id,
      title: s.title || s.id,
      alternativeTitle: s.alternativeTitle || '',
      poster: s.poster || null,
      type: s.type || '',
      isActive: Boolean(s.isActive || s.id === anime.id),
    });
  });

  (anime.related || []).forEach(r => {
    if (!r?.id || map.has(r.id)) return;
    const rType = String(r.type || '').toUpperCase();
    const rStem = franchiseStem(r.title);
    const matchesStem = baseStem.length >= 4 && (rStem === baseStem || String(r.title || '').toLowerCase().includes(baseStem));
    if (matchesStem && ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'].includes(rType)) {
      map.set(r.id, {
        id: r.id,
        title: r.title || r.id,
        alternativeTitle: r.alternativeTitle || '',
        poster: r.poster || null,
        type: r.type || '',
        isActive: r.id === anime.id,
      });
    }
  });

  const list = [...map.values()];
  if (list.length > 0 && !list.some(x => x.isActive)) {
    list.unshift({
      id: anime.id,
      title: anime.title || anime.id,
      alternativeTitle: anime.alternativeTitle || anime.japanese || '',
      poster: anime.poster || null,
      type: anime.type || '',
      isActive: true,
    });
  }
  return list;
}

/* ---------- API + Optional Debug Trace ---------- */
function recordTrace(entry) {
  state.traces.unshift(entry);
  if (state.traces.length > 40) state.traces.pop();
  els.traceCount.textContent = String(state.traces.length);
  els.traceLatest.textContent = `${entry.status || 'ERR'} · ${entry.url} · ${entry.ms}ms`;
  renderTraceList();
  if (state.activeTraceId === null) selectTrace(entry.id);
}

function renderTraceList() {
  els.traceList.innerHTML = '';
  for (const t of state.traces) {
    const btn = el('button', `trace-row${t.id === state.activeTraceId ? ' is-active' : ''}`);
    btn.type = 'button';
    btn.appendChild(el('span', '', t.status || 'ERR'));
    btn.appendChild(el('span', 'trace-url', t.url));
    btn.appendChild(el('span', 'trace-ms', `${t.ms}ms`));
    btn.addEventListener('click', () => selectTrace(t.id));
    els.traceList.appendChild(btn);
  }
}

function selectTrace(id) {
  state.activeTraceId = id;
  const item = state.traces.find(t => t.id === id);
  if (!item) return;
  els.traceDetailTitle.textContent = `${item.method} ${item.url} (${item.ms}ms)`;
  try {
    els.traceJson.textContent = JSON.stringify(item.payload, null, 2);
  } catch {
    els.traceJson.textContent = String(item.payload);
  }
  els.copyTraceJsonBtn.disabled = false;
  renderTraceList();
}

const clientCache = new Map();
const clientInflight = new Map();

function clientCacheMeta(url) {
  if (url.startsWith('/api/v2/play/')) {
    const u = new URL(url, window.location.origin);
    const norm = `${u.pathname}?type=${u.searchParams.get('type') || 'sub'}&q=${u.searchParams.get('q') || '720'}`;
    return { key: norm, ttl: 8 * 60 * 1000 };
  }
  if (
    url.startsWith('/api/v2/anime/') ||
    url.startsWith('/api/v2/episodes/') ||
    url.startsWith('/api/v2/servers/') ||
    url.startsWith('/api/v2/extract') ||
    url.startsWith('/api/v2/characters/') ||
    url.startsWith('/api/v2/character/') ||
    url === '/api/v2/genres'
  ) {
    return { key: url, ttl: 5 * 60 * 1000 };
  }
  if (url.startsWith('/api/v2/jw/providers')) {
    return { key: url, ttl: 30 * 60 * 1000 };
  }
  if (url.startsWith('/api/v2/jw/details/') || url.startsWith('/api/v2/jw/episodes/')) {
    return { key: url, ttl: 15 * 60 * 1000 };
  }
  if (url.startsWith('/api/v2/jw/')) {
    return { key: url, ttl: 5 * 60 * 1000 };
  }
  if (
    url === '/api/v2/home' ||
    url === '/api/v2/schedules' ||
    url.startsWith('/api/v2/news') ||
    url.startsWith('/api/v2/animes/')
  ) {
    return { key: url, ttl: 2 * 60 * 1000 };
  }
  return null;
}

async function apiFetch(url, options = {}) {
  const start = performance.now();
  const id = `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
  const method = (options.method || 'GET').toUpperCase();
  const cacheMeta = method === 'GET' ? clientCacheMeta(url) : null;

  if (cacheMeta && !options.skipCache) {
    const hit = clientCache.get(cacheMeta.key);
    if (hit && hit.expiresAt > Date.now()) {
      if (!options.silent) recordTrace({ id, method, url, status: 200, ms: 0, payload: hit.payload });
      return hit.payload;
    }
    const pending = clientInflight.get(cacheMeta.key);
    if (pending) return pending;
  }

  let status = 0;
  let payload = null;
  const run = (async () => {
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      });
      status = res.status;
      payload = await res.json();
      const ms = Math.round(performance.now() - start);
      if (!options.silent && (!url.startsWith('/api/v2/downloads') || method !== 'GET')) {
        recordTrace({ id, method, url, status, ms, payload });
      }
      if (!res.ok || payload?.success === false) {
        throw new Error(payload?.message || `HTTP ${res.status}`);
      }
      if (cacheMeta) {
        if (clientCache.size > 160) {
          const oldest = clientCache.keys().next().value;
          if (oldest) clientCache.delete(oldest);
        }
        clientCache.set(cacheMeta.key, { payload, expiresAt: Date.now() + cacheMeta.ttl });
      }
      return payload;
    } catch (err) {
      const ms = Math.round(performance.now() - start);
      if (!options.silent && payload === null) {
        recordTrace({ id, method, url, status, ms, payload: { error: err.message } });
      }
      throw err;
    } finally {
      if (cacheMeta) clientInflight.delete(cacheMeta.key);
    }
  })();

  if (cacheMeta) clientInflight.set(cacheMeta.key, run);
  return run;
}

/* ---------- Navigation, History & Mobile Back-Swipe ---------- */
const ROUTE_LABELS = {
  discover: 'Home',
  browse: 'Browse Anime',
  cinema: 'Movies & TV',
  library: 'My List',
  downloads: 'Downloads',
  profile: 'Profile',
  watch: 'Now Playing',
};

function labelForHash(rawHash) {
  const h = String(rawHash || '').replace(/^#\/?/, '');
  const seg = h.split('?')[0].split('/')[0] || 'discover';
  if (seg === 'discover' && h.includes('q=')) return 'Search';
  return ROUTE_LABELS[seg] || 'Back';
}

function buildCurrentHash() {
  if (state.view === 'watch' && state.currentAnime?.id) {
    const base = `#/watch/${encodeURIComponent(state.currentAnime.id)}`;
    const qs = new URLSearchParams();
    if (state.currentAnime.jwData) {
      if (state.currentAnime.jwData.type === 'SHOW') {
        qs.set('s', String(state.currentEpisode?.seasonNumber || state.currentJwSeason || 1));
        qs.set('e', String(state.currentEpisode?.episodeNumber || 1));
      } else {
        qs.set('type', 'movie');
      }
    } else {
      if (state.currentEpisode?.id) qs.set('ep', state.currentEpisode.id);
      qs.set('audio', state.audioType || 'sub');
    }
    const qStr = qs.toString();
    return qStr ? `${base}?${qStr}` : base;
  }
  if (state.view === 'discover' && els.searchResultsSection && !els.searchResultsSection.hidden && state.lastSearchQuery) {
    return `#/discover?q=${encodeURIComponent(state.lastSearchQuery)}`;
  }
  if (state.view === 'library') {
    return `#/library?tab=${encodeURIComponent(state.libraryTab || 'continue')}`;
  }
  if (state.view === 'cinema') {
    const qs = new URLSearchParams();
    if (state.jwType && state.jwType !== 'ALL') qs.set('type', state.jwType);
    if (state.jwQuery) qs.set('q', state.jwQuery);
    const qStr = qs.toString();
    return `#/cinema${qStr ? `?${qStr}` : ''}`;
  }
  return `#/${state.view || 'discover'}`;
}

function recordRoute(mode = 'push', customLabel = null) {
  if (state.suppressRouteSync) return;
  const hash = buildCurrentHash();
  const prevTop = state.routeStack[state.routeStack.length - 1];
  if (prevTop && prevTop.hash && prevTop.hash !== hash) {
    try { sessionStorage.setItem(PREV_HASH_KEY, prevTop.hash); } catch { /* ignore */ }
  }
  try { sessionStorage.setItem(ROUTE_HASH_KEY, hash); } catch { /* ignore */ }
  const entry = {
    hash,
    view: state.view,
    label: customLabel || labelForHash(hash),
    query: state.lastSearchQuery || '',
  };
  if (mode === 'push') {
    if (location.hash === hash && state.routeStack.length > 0) {
      state.routeStack[state.routeStack.length - 1] = entry;
      return;
    }
    const prevLabel = prevTop?.label || null;
    try { history.pushState({ kdHash: hash, kdLabel: entry.label, kdPrevLabel: prevLabel }, '', hash); } catch { location.hash = hash; }
    state.internalHistoryDepth++;
    state.routeStack.push(entry);
    if (state.routeStack.length > 25) state.routeStack.shift();
  } else {
    const keepPrevLabel = history.state?.kdPrevLabel ?? state.routeStack[state.routeStack.length - 2]?.label ?? null;
    try { history.replaceState({ kdHash: hash, kdLabel: entry.label, kdPrevLabel: keepPrevLabel }, '', hash); } catch { /* ignore */ }
    if (state.routeStack.length) state.routeStack[state.routeStack.length - 1] = entry;
    else state.routeStack.push(entry);
  }
}

function switchView(view, opts = {}) {
  // Always dismiss floating overlays so switching tabs never leaves stale modals stuck above the view
  if (els.searchOverlay && !els.searchOverlay.hidden) closeSearchOverlay();
  if (els.modalBackdrop && !els.modalBackdrop.hidden) closeModal();
  if (state.view === 'watch' && view !== 'watch') {
    if (state.playerInstance?.video) beaconProgress(state.playerInstance.video);
    state.watchSeq = (state.watchSeq || 0) + 1;
    state.currentServer = null;
    clearInterval(state.nextAirInterval);
    destroyActivePlayer();
  }
  state.view = view;
  document.body.dataset.view = view;
  const views = {
    discover: els.discoverView,
    cinema: els.cinemaView,
    browse: els.browseView,
    watch: els.watchView,
    library: els.libraryView,
    downloads: els.downloadsView,
    profile: els.profileView,
  };
  Object.entries(views).forEach(([k, node]) => {
    if (node) node.hidden = k !== view;
  });
  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.nav === view);
  });
  if (view === 'cinema' && !state.jwLoaded) loadCinemaInitial();
  if (view === 'browse' && !state.genres.length) loadGenresAndFilter();
  if (view === 'library') renderLibrary();
  if (view === 'downloads') loadDownloads();
  if (view === 'profile') renderProfileView();
  if (view === 'discover') {
    renderContinueWatching();
    renderFavoritesShelf();
    renderForYouShelf();
  }
  if (!opts.skipHistory && view !== 'watch') {
    recordRoute(opts.replaceHistory ? 'replace' : 'push');
  }
  if (!opts.keepScroll) {
    window.scrollTo(0, 0);
  }
}

function getBackTargetLabel() {
  if (els.searchOverlay && !els.searchOverlay.hidden) return 'Close Search';
  if (els.modalBackdrop && !els.modalBackdrop.hidden) return 'Close';
  if (history.state?.kdPrevLabel) return history.state.kdPrevLabel;
  if (state.routeStack.length > 1) {
    return state.routeStack[state.routeStack.length - 2]?.label || 'Back';
  }
  try {
    const prev = sessionStorage.getItem(PREV_HASH_KEY);
    if (prev && prev !== buildCurrentHash() && !prev.startsWith('#/watch')) return labelForHash(prev);
  } catch { /* ignore */ }
  return 'Home';
}

function canGoBack() {
  if ((els.searchOverlay && !els.searchOverlay.hidden) || (els.modalBackdrop && !els.modalBackdrop.hidden)) {
    return true;
  }
  if (state.internalHistoryDepth > 0 || state.view !== 'discover') return true;
  if (els.searchResultsSection && !els.searchResultsSection.hidden) return true;
  try {
    const prev = sessionStorage.getItem(PREV_HASH_KEY);
    return Boolean(prev && prev !== buildCurrentHash() && !prev.startsWith('#/watch'));
  } catch {
    return false;
  }
}

async function applyRouteHash(rawHash, opts = {}) {
  const hash = String(rawHash || '').trim();
  if (!hash || hash === '#' || hash === '#/') {
    els.searchResultsSection.hidden = true;
    state.lastSearchQuery = '';
    state.suppressRouteSync = true;
    try { switchView('discover', { skipHistory: true, keepScroll: true }); } finally { state.suppressRouteSync = false; }
    if (!opts.fromPopstate) recordRoute('replace');
    return;
  }
  const body = hash.replace(/^#\/?/, '');
  const qIdx = body.indexOf('?');
  const pathPart = qIdx >= 0 ? body.slice(0, qIdx) : body;
  const params = new URLSearchParams(qIdx >= 0 ? body.slice(qIdx + 1) : '');
  const parts = pathPart.split('/').filter(Boolean);
  const seg = (parts[0] || 'discover').toLowerCase();

  state.suppressRouteSync = true;
  try {
    if (seg === 'watch' && parts[1]) {
      const targetId = decodeURIComponent(parts.slice(1).join('/'));
      const epId = params.get('ep') || null;
      const audioType = params.get('audio') || null;
      const sNum = params.get('s') ? Number(params.get('s')) : undefined;
      const eNum = params.get('e') ? Number(params.get('e')) : undefined;
      const alreadySameWatch =
        state.view === 'watch' &&
        state.currentAnime?.id === targetId &&
        (!epId || state.currentEpisode?.id === epId) &&
        (!sNum || Number(state.currentEpisode?.seasonNumber || 1) === sNum) &&
        (!eNum || Number(state.currentEpisode?.episodeNumber || 1) === eNum);
      if (alreadySameWatch) return;

      await openAnime(targetId, {
        ...(epId ? { episodeId: epId } : {}),
        ...(audioType ? { audioType } : {}),
        ...(sNum ? { seasonNumber: sNum } : {}),
        ...(eNum ? { episodeNumber: eNum } : {}),
        skipHistory: true,
        replaceHistory: true,
      });
      return;
    }

    if (seg === 'discover') {
      const q = (params.get('q') || '').trim();
      if (q) {
        await runSearch(q, 1, { skipHistory: true });
      } else {
        els.searchResultsSection.hidden = true;
        state.lastSearchQuery = '';
        switchView('discover', { skipHistory: true });
      }
      return;
    }

    if (seg === 'cinema') {
      const t = params.get('type');
      const q = params.get('q');
      if (t) state.jwType = t;
      if (q !== null) {
        state.jwQuery = q;
        if (els.jwSearchInput) els.jwSearchInput.value = q;
      }
      switchView('cinema', { skipHistory: true });
      return;
    }

    if (seg === 'library') {
      const tab = params.get('tab');
      if (tab) state.libraryTab = tab;
      switchView('library', { skipHistory: true });
      return;
    }

    if (['browse', 'downloads', 'profile'].includes(seg)) {
      switchView(seg, { skipHistory: true });
      return;
    }

    switchView('discover', { skipHistory: true });
  } finally {
    state.suppressRouteSync = false;
  }
}

async function goBack() {
  if (els.searchOverlay && !els.searchOverlay.hidden) {
    closeSearchOverlay();
    return;
  }
  if (els.modalBackdrop && !els.modalBackdrop.hidden) {
    closeModal();
    return;
  }
  if (state.internalHistoryDepth > 0) {
    history.back();
    return;
  }
  try {
    const prevHash = sessionStorage.getItem(PREV_HASH_KEY);
    if (prevHash && prevHash !== buildCurrentHash() && !prevHash.startsWith('#/watch')) {
      sessionStorage.removeItem(PREV_HASH_KEY);
      await applyRouteHash(prevHash, { replace: true });
      recordRoute('replace');
      return;
    }
  } catch { /* ignore */ }
  els.searchResultsSection.hidden = true;
  state.lastSearchQuery = '';
  switchView('discover', { replaceHistory: true });
}

window.addEventListener('popstate', () => {
  if (state.internalHistoryDepth > 0) state.internalHistoryDepth--;
  if (state.routeStack.length > 1) state.routeStack.pop();
  try {
    if (state.routeStack.length >= 2) {
      sessionStorage.setItem(PREV_HASH_KEY, state.routeStack[state.routeStack.length - 2].hash);
    } else {
      sessionStorage.removeItem(PREV_HASH_KEY);
    }
  } catch { /* ignore */ }
  void applyRouteHash(location.hash || '#/discover', { fromPopstate: true });
});

function setupMobileBackSwipe() {
  const pill = el('div', 'swipe-back-pill');
  pill.id = 'swipeBackPill';
  pill.hidden = true;
  pill.append(el('span', 'swipe-back-arrow', '‹'));
  const labelEl = el('span', 'swipe-back-label', 'Back');
  pill.append(labelEl);
  document.body.appendChild(pill);

  let tracking = false;
  let activePointerId = null;
  let mode = null; // null | 'swipe' | 'scroll'
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  const threshold = () => Math.min(82, Math.max(58, window.innerWidth * 0.18));

  const resetPill = () => {
    tracking = false;
    activePointerId = null;
    mode = null;
    lastDx = 0;
    pill.hidden = true;
    pill.classList.remove('is-ready');
  };

  document.addEventListener('pointerdown', e => {
    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
    const isMobileViewportDrag = window.innerWidth <= 900 && e.button === 0;
    if ((!isTouch && !isMobileViewportDrag) || !els.welcomeGate.hidden) {
      resetPill();
      return;
    }
    if (!canGoBack()) {
      resetPill();
      return;
    }
    const x = Number(e.clientX) || 0;
    const y = Number(e.clientY) || 0;
    if (
      x > 36 &&
      e.target?.closest?.(
        '.vp-timeline-wrap, .vp-vol-slider, input, select, textarea, .hero-spotlight, #heroSection, .cinema-poster-row, .horizontal-row, .watch-seasons-strip, .day-tabs, .underline-tabs, .ep-range-bar, .jw-provider-bar, .series-filter-bar, .jw-season-tabs, .scroll-wrap'
      )
    ) {
      resetPill();
      return;
    }
    tracking = true;
    activePointerId = e.pointerId;
    startX = x;
    startY = y;
    lastDx = 0;
    mode = null;
  }, { passive: true });

  document.addEventListener('pointermove', e => {
    if (!tracking || e.pointerId !== activePointerId) return;
    const dx = (Number(e.clientX) || 0) - startX;
    const dy = (Number(e.clientY) || 0) - startY;

    if (!mode) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        mode = 'swipe';
        labelEl.textContent = getBackTargetLabel();
        const clampedY = Math.max(88, Math.min(window.innerHeight - 108, startY - 22));
        pill.style.top = `${clampedY}px`;
        pill.hidden = false;
      } else {
        mode = 'scroll';
        tracking = false;
        return;
      }
    }

    if (mode === 'swipe') {
      lastDx = dx;
      const offsetX = Math.min(20, Math.max(-52, -52 + dx * 0.85));
      pill.style.transform = `translate3d(${offsetX}px, 0, 0)`;
      pill.classList.toggle('is-ready', dx >= threshold());
    }
  }, { passive: true });

  const finishPointer = e => {
    if (!tracking || (e && e.pointerId !== activePointerId)) return;
    const triggered = mode === 'swipe' && lastDx >= threshold();
    resetPill();
    if (triggered) void goBack();
  };

  document.addEventListener('pointerup', finishPointer, { passive: true });
  document.addEventListener('pointercancel', resetPill, { passive: true });
}

function openSearchOverlay() {
  if (!els.searchOverlay) return;
  els.searchOverlay.hidden = false;
  requestAnimationFrame(() => {
    els.searchInput.focus();
    els.searchInput.select();
  });
}

function closeSearchOverlay() {
  if (!els.searchOverlay) return;
  els.searchOverlay.hidden = true;
  els.suggestionsPanel.hidden = true;
}

/* ---------- Avatar Helper & Welcome / Sign-In Gate ---------- */
function avatarSrc(val) {
  if (!val || typeof val !== 'string') return '';
  if (val.startsWith('avatars/')) return `/assets/${val}`;
  if (val.startsWith('/assets/')) return val;
  return `/assets/badges/${encodeURIComponent(val)}`;
}

function findAvatarMeta(val) {
  if (!val) return null;
  return state.avatars.find(a => `avatars/${a.file}` === val || a.url === val) || null;
}

function buildWelcomeMarquee() {
  const posters = [
    ...(state.home?.spotlight || []),
    ...(state.home?.trending || []),
    ...(state.home?.topAiring || []),
    ...(state.home?.mostPopular || []),
  ]
    .map(x => safeUrl(x.poster))
    .filter(Boolean);
  const fallback = state.avatars.map(a => a.url);
  const source = posters.length >= 8 ? [...new Set(posters)].slice(0, 14) : fallback;
  if (!source.length) return;
  const fillRow = (container, list) => {
    container.innerHTML = '';
    const doubled = [...list, ...list];
    doubled.forEach(src => {
      const img = el('img');
      img.src = src;
      img.alt = '';
      img.loading = 'eager';
      container.appendChild(img);
    });
  };
  fillRow(els.welcomeMarqueeA, source);
  fillRow(els.welcomeMarqueeB, [...source].reverse());
}

function showWelcomeGate(startInCreator = false) {
  els.welcomeGate.classList.remove('is-exiting');
  els.welcomeGate.hidden = false;
  document.body.classList.add('welcome-open');
  els.welcomePickerPanel.hidden = startInCreator;
  els.welcomeCreateForm.hidden = !startInCreator;
  if (!state.welcomeIcon && state.avatars.length) {
    state.welcomeIcon = `avatars/${state.avatars[0].file}`;
  }
  buildWelcomeMarquee();
  renderWelcomeProfilesRow();
  renderWelcomeCreator();
}

function renderWelcomeProfilesRow() {
  els.welcomeProfilesRow.innerHTML = '';
  state.profiles.forEach((prof, idx) => {
    const tile = el('button', 'welcome-profile-tile');
    tile.type = 'button';
    tile.style.setProperty('--i', String(idx));
    const frame = el('div', 'welcome-tile-frame');
    const src = avatarSrc(prof.avatarBadge);
    if (src) {
      const img = el('img');
      img.src = src;
      img.alt = prof.name;
      frame.appendChild(img);
    } else {
      frame.appendChild(el('span', 'profile-name-lg', (prof.name || 'G').slice(0, 1).toUpperCase()));
    }
    tile.append(frame, el('span', 'welcome-tile-name', prof.name));
    tile.addEventListener('click', async () => {
      await apiFetch(`/api/v2/profiles/${encodeURIComponent(prof.id)}/activate`, { method: 'POST' });
      state.activeProfileId = prof.id;
      enterApp();
    });
    els.welcomeProfilesRow.appendChild(tile);
  });

  // Add Profile tile right in the same centered row
  const addTile = el('button', 'welcome-profile-tile welcome-tile-add');
  addTile.type = 'button';
  addTile.style.setProperty('--i', String(state.profiles.length));
  const addFrame = el('div', 'welcome-tile-frame');
  addFrame.appendChild(el('span', '', '+'));
  addTile.append(addFrame, el('span', 'welcome-tile-name', 'Add Profile'));
  addTile.addEventListener('click', () => {
    els.welcomePickerPanel.hidden = true;
    els.welcomeCreateForm.hidden = false;
    renderWelcomeCreator();
    setTimeout(() => els.welcomeNameInput.focus(), 80);
  });
  els.welcomeProfilesRow.appendChild(addTile);
}

function renderWelcomeCreator() {
  const meta = findAvatarMeta(state.welcomeIcon) || state.avatars[0];
  if (meta) {
    els.welcomePreviewImg.src = meta.url;
    els.welcomePreviewImg.alt = meta.name;
    els.welcomePreviewChar.textContent = `${meta.name} · ${meta.series}`;
  }
  els.welcomePreviewName.textContent = els.welcomeNameInput.value.trim() || 'New Viewer';

  const seriesList = ['All', ...new Set(state.avatars.map(a => a.series))];
  els.welcomeSeriesFilter.innerHTML = '';
  seriesList.forEach(series => {
    const pill = el('button', `series-pill${state.welcomeSeries === series ? ' is-active' : ''}`, series);
    pill.type = 'button';
    pill.addEventListener('click', () => {
      state.welcomeSeries = series;
      renderWelcomeCreator();
    });
    els.welcomeSeriesFilter.appendChild(pill);
  });

  const shown = state.welcomeSeries === 'All'
    ? state.avatars
    : state.avatars.filter(a => a.series === state.welcomeSeries);
  els.welcomeIconPicker.innerHTML = '';
  shown.forEach(av => {
    const key = `avatars/${av.file}`;
    const btn = el('button', `avatar-option${state.welcomeIcon === key ? ' is-selected' : ''}`);
    btn.type = 'button';
    const frame = el('div', 'avatar-option-frame');
    const img = el('img');
    img.src = av.url;
    img.alt = av.name;
    frame.appendChild(img);
    btn.append(frame, el('span', '', av.name.split(' ')[0]));
    btn.addEventListener('click', () => {
      state.welcomeIcon = key;
      els.welcomePreviewWrap.classList.remove('is-pop');
      void els.welcomePreviewWrap.offsetWidth;
      els.welcomePreviewWrap.classList.add('is-pop');
      renderWelcomeCreator();
    });
    els.welcomeIconPicker.appendChild(btn);
  });
}

function enterApp() {
  sessionStorage.setItem(SESSION_KEY, '1');
  els.welcomeGate.classList.add('is-exiting');
  document.body.classList.remove('welcome-open');
  state.audioType = getSettings().defaultAudio || 'sub';
  applySettings();
  if (state.view === 'profile') renderProfileView();
  setTimeout(() => {
    els.welcomeGate.hidden = true;
    els.welcomeGate.classList.remove('is-exiting');
    if (state.pendingInitialHash) {
      const h = state.pendingInitialHash;
      state.pendingInitialHash = null;
      void applyRouteHash(h, { replace: true }).then(() => recordRoute('replace'));
    }
  }, 360);
}

/* ---------- Settings ---------- */
function applySettings() {
  const s = getSettings();
  const root = document.documentElement;
  root.setAttribute('data-theme', s.theme || 'obsidian');
  root.setAttribute('data-poster-mode', s.posterMode || 'color');
  root.setAttribute('data-density', s.density || 'comfortable');
  root.setAttribute('data-sub-size', s.subtitleSize || 'md');
  root.setAttribute('data-sub-bg', s.subtitleBg || 'subtle');
  const themeBg = { obsidian: '#09090a', graphite: '#131314', paper: '#f5f5f2' };
  if (els.themeColorMeta) els.themeColorMeta.content = themeBg[s.theme] || '#09090a';
  els.filmGrainOverlay.hidden = !s.filmGrain;
  els.scheduleSection.hidden = !s.showSchedule;
  els.newsSection.hidden = !s.showNews;
  els.traceDock.hidden = !s.showTraceDock;
  document.body.classList.toggle('no-trace-dock', !s.showTraceDock);
  renderHeaderProfile();
  renderContinueWatching();
  renderFavoritesShelf();
}

function renderHeaderProfile() {
  const p = activeProfile();
  if (!p) return;
  els.headerProfileName.textContent = p.name;
  const fillAvatar = target => {
    if (!target) return;
    target.innerHTML = '';
    const src = avatarSrc(p.avatarBadge);
    if (src) {
      const img = el('img');
      img.src = src;
      img.alt = '';
      target.appendChild(img);
    } else {
      target.textContent = (p.name || 'G').slice(0, 1).toUpperCase();
    }
  };
  fillAvatar(els.headerAvatar);
  fillAvatar(els.mobileNavAvatar);
}

async function loadBadges() {
  try {
    const res = await apiFetch('/api/v2/badges');
    state.badges = Array.isArray(res.data) ? res.data : [];
  } catch {
    state.badges = [];
  }
}

async function loadAvatars() {
  try {
    const res = await apiFetch('/api/v2/avatars');
    state.avatars = Array.isArray(res.data) ? res.data : [];
  } catch {
    state.avatars = [];
  }
}

async function loadProfiles() {
  const res = await apiFetch('/api/v2/profiles');
  state.activeProfileId = res.data.activeProfileId;
  state.profiles = res.data.profiles;
  applySettings();
}

async function persistSettingsPatch(patch) {
  const p = activeProfile();
  if (!p) return;
  p.settings = { ...p.settings, ...patch };
  applySettings();
  try {
    await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ settings: p.settings }),
    });
  } catch (err) {
    toast(err.message);
  }
}

/* ---------- Profile View ---------- */
function renderProfileView() {
  const p = activeProfile();
  if (!p) return;
  state.draftAvatarBadge = p.avatarBadge || null;
  state.draftProfileBadges = [...(p.profileBadges || [])];
  state.draftBannerUrl = p.bannerUrl || null;

  const wl = Object.values(p.watchlist || {});
  const totalSec = Object.values(p.progress || {}).reduce((acc, item) => acc + (Number(item.currentTime) || 0), 0);
  const hoursLogged = (totalSec / 3600).toFixed(1);
  const ratings = wl.filter(x => typeof x.rating === 'number').map(x => x.rating);
  const avgRating = ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : '—';

  // Rich Banner Showcase Card
  els.activeProfileCard.innerHTML = '';
  const bannerWrap = el('div', 'profile-banner-media');
  if (p.bannerUrl) {
    const bImg = imgWithFallback(p.bannerUrl, '', '');
    bannerWrap.appendChild(bImg);
  }
  bannerWrap.appendChild(el('div', 'profile-banner-scrim'));
  els.activeProfileCard.appendChild(bannerWrap);

  const body = el('div', 'profile-banner-body');
  const av = el('div', `profile-banner-avatar ring-${p.accentStyle || 'solid'}`);
  const avSrc = avatarSrc(p.avatarBadge);
  if (avSrc) {
    const img = el('img');
    img.src = avSrc;
    img.alt = p.name;
    av.appendChild(img);
  } else {
    av.textContent = p.name.slice(0, 1).toUpperCase();
  }
  body.appendChild(av);

  const info = el('div', 'profile-banner-info');
  const head = el('div', 'profile-banner-head');
  head.appendChild(el('h2', 'profile-name-lg', p.name));
  if (p.titleTag) head.appendChild(el('span', 'profile-title-tag', p.titleTag));
  info.appendChild(head);

  const metaLine = el('div', 'profile-meta-line');
  metaLine.appendChild(el('span', '', p.handle || '@viewer'));
  if (p.location) metaLine.appendChild(el('span', '', p.location));
  if (p.favoriteGenre) metaLine.appendChild(el('span', '', `Favorite: ${p.favoriteGenre}`));
  metaLine.appendChild(el('span', '', `Joined ${new Date(p.createdAt || Date.now()).toLocaleDateString()}`));
  info.appendChild(metaLine);

  if (p.bio) info.appendChild(el('p', 'profile-bio', p.bio));
  if (p.quote) info.appendChild(el('p', 'profile-quote', `"${p.quote}"`));

  if ((p.profileBadges || []).length > 0) {
    const sr = el('div', 'profile-stamps-row');
    sr.style.marginTop = '10px';
    p.profileBadges.forEach(file => {
      const box = el('span', 'profile-stamp-badge');
      box.title = file.replace(/^badge-/, '').replace(/\.[^.]+$/, '');
      const img = el('img');
      img.src = `/assets/badges/${encodeURIComponent(file)}`;
      img.alt = box.title;
      box.appendChild(img);
      sr.appendChild(box);
    });
    info.appendChild(sr);
  }
  body.appendChild(info);

  const sg = el('div', 'profile-banner-stats');
  [
    ['Favorites', p.favorites?.length || 0],
    ['Following', p.following?.length || 0],
    ['Watched', p.history?.length || 0],
    ['Done', wl.filter(x => x.status === 'completed').length],
    ['Hours', hoursLogged],
    ['Avg Score', avgRating],
  ].forEach(([label, val]) => {
    const cell = el('div', 'stat-cell');
    cell.appendChild(el('strong', '', String(val)));
    cell.appendChild(el('span', '', label));
    sg.appendChild(cell);
  });
  body.appendChild(sg);
  els.activeProfileCard.appendChild(body);

  // Switcher List
  els.profileSwitcherList.innerHTML = '';
  state.profiles.forEach(prof => {
    const btn = el('button', `switcher-item${prof.id === p.id ? ' is-active' : ''}`);
    btn.type = 'button';
    const pSrc = avatarSrc(prof.avatarBadge);
    if (pSrc) {
      const img = el('img');
      img.src = pSrc;
      img.alt = '';
      btn.appendChild(img);
    }
    const tw = el('div');
    tw.appendChild(el('div', '', prof.name));
    tw.appendChild(el('div', 'profile-handle', prof.titleTag || prof.handle || ''));
    btn.appendChild(tw);
    btn.addEventListener('click', async () => {
      await apiFetch(`/api/v2/profiles/${encodeURIComponent(prof.id)}/activate`, { method: 'POST' });
      state.activeProfileId = prof.id;
      applySettings();
      renderProfileView();
      toast(`Switched to ${prof.name}`);
    });
    els.profileSwitcherList.appendChild(btn);
  });
  els.deleteProfileBtn.disabled = state.profiles.length <= 1;

  // Following mini-list on sidebar
  els.profileFollowingList.innerHTML = '';
  const follows = p.following || [];
  if (!follows.length) {
    els.profileFollowingList.appendChild(el('div', 'muted-note', 'Follow characters or voice actors on any show page.'));
  } else {
    follows.slice(0, 6).forEach(f => {
      const row = el('button', 'following-mini-item');
      row.type = 'button';
      row.appendChild(imgWithFallback(f.imageUrl, '', f.name));
      const tw = el('div');
      tw.style.minWidth = '0';
      tw.appendChild(el('div', 'continue-title', f.name));
      tw.appendChild(el('div', 'profile-handle', f.type === 'people' ? 'Voice Actor' : (f.role || 'Character')));
      row.appendChild(tw);
      row.addEventListener('click', () => openCharacterModal(f.id));
      els.profileFollowingList.appendChild(row);
    });
  }

  els.profNameInput.value = p.name;
  els.profHandleInput.value = p.handle || '';
  els.profTitleTagInput.value = p.titleTag || '';
  els.profGenreInput.value = p.favoriteGenre || '';
  els.profLocationInput.value = p.location || '';
  els.profAccentInput.value = p.accentStyle || 'solid';
  els.profBioInput.value = p.bio || '';
  els.profQuoteInput.value = p.quote || '';
  renderBannerPicker();
  renderBadgePickers();

  const s = getSettings();
  $('setTheme').value = s.theme;
  $('setPosterMode').value = s.posterMode;
  $('setDefaultAudio').value = s.defaultAudio;
  $('setDefaultQuality').value = s.defaultQuality;
  $('setAutoPlayNext').checked = Boolean(s.autoPlayNext);
  $('setAutoSkipIntro').checked = Boolean(s.autoSkipIntro);
  $('setDensity').value = s.density;
  $('setSubtitleSize').value = s.subtitleSize;
  $('setDefaultSpeed').value = String(s.defaultSpeed);
  $('setSubtitleBg').value = s.subtitleBg;
  $('setSubtitlesOn').checked = Boolean(s.subtitlesOn);
  $('setAutoSkipOutro').checked = Boolean(s.autoSkipOutro);
  $('setFilmGrain').checked = Boolean(s.filmGrain);
  $('setSandboxIframe').checked = Boolean(s.sandboxIframe);
  $('setShowSchedule').checked = Boolean(s.showSchedule);
  $('setShowNews').checked = Boolean(s.showNews);
  $('setShowTraceDock').checked = Boolean(s.showTraceDock);
}

function renderBannerPicker() {
  els.bannerPickerGrid.innerHTML = '';
  const noneBtn = el('button', `banner-option${!state.draftBannerUrl ? ' is-selected' : ''}`, 'Minimal');
  noneBtn.type = 'button';
  noneBtn.addEventListener('click', () => {
    state.draftBannerUrl = null;
    renderBannerPicker();
  });
  els.bannerPickerGrid.appendChild(noneBtn);

  const candidates = [...(state.home?.spotlight || []), ...(activeProfile()?.favorites || [])]
    .filter(x => x?.poster)
    .filter((x, i, arr) => arr.findIndex(y => y.poster === x.poster) === i)
    .slice(0, 9);

  candidates.forEach(item => {
    const btn = el('button', `banner-option${state.draftBannerUrl === item.poster ? ' is-selected' : ''}`);
    btn.type = 'button';
    btn.title = item.title || 'Banner';
    btn.appendChild(imgWithFallback(item.poster, '', item.title || ''));
    btn.addEventListener('click', () => {
      state.draftBannerUrl = item.poster;
      renderBannerPicker();
    });
    els.bannerPickerGrid.appendChild(btn);
  });
}

function renderBadgePickers() {
  const seriesList = ['All', ...new Set(state.avatars.map(a => a.series))];
  els.profileSeriesFilter.innerHTML = '';
  seriesList.forEach(series => {
    const pill = el('button', `series-pill${state.profileSeries === series ? ' is-active' : ''}`, series);
    pill.type = 'button';
    pill.addEventListener('click', () => {
      state.profileSeries = series;
      renderBadgePickers();
    });
    els.profileSeriesFilter.appendChild(pill);
  });

  const shown = state.profileSeries === 'All'
    ? state.avatars
    : state.avatars.filter(a => a.series === state.profileSeries);

  els.avatarStampPicker.innerHTML = '';
  shown.forEach(av => {
    const key = `avatars/${av.file}`;
    const btn = el('button', `avatar-option${state.draftAvatarBadge === key ? ' is-selected' : ''}`);
    btn.type = 'button';
    const frame = el('div', 'avatar-option-frame');
    const img = el('img');
    img.src = av.url;
    img.alt = av.name;
    frame.appendChild(img);
    btn.append(frame, el('span', '', av.name.split(' ')[0]));
    btn.addEventListener('click', () => {
      state.draftAvatarBadge = key;
      renderBadgePickers();
    });
    els.avatarStampPicker.appendChild(btn);
  });

  els.profileStampsPicker.innerHTML = '';
  state.badges.forEach(b => {
    const selected = state.draftProfileBadges.includes(b.file);
    const btn = el('button', `badge-option${selected ? ' is-selected' : ''}`);
    btn.type = 'button';
    const img = el('img');
    img.src = b.url;
    img.alt = b.label;
    btn.appendChild(img);
    btn.appendChild(el('span', '', b.label));
    btn.addEventListener('click', () => {
      if (state.draftProfileBadges.includes(b.file)) {
        state.draftProfileBadges = state.draftProfileBadges.filter(x => x !== b.file);
      } else if (state.draftProfileBadges.length < 6) {
        state.draftProfileBadges.push(b.file);
      } else {
        toast('Up to 6 badges');
      }
      renderBadgePickers();
    });
    els.profileStampsPicker.appendChild(btn);
  });
}

/* ---------- Favorites, Following, List, Exact Progress ---------- */
function isFavorited(id) {
  return Boolean(activeProfile()?.favorites?.some(f => f.id === id));
}

function isFollowing(id) {
  return Boolean(activeProfile()?.following?.some(f => f.id === id));
}

async function toggleFollow(entry) {
  const p = activeProfile();
  if (!p || !entry?.id) return false;
  try {
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/follow`, {
      method: 'POST',
      body: JSON.stringify(entry),
    });
    p.following = res.data.followingList;
    toast(res.data.following ? `Following ${entry.name}` : `Unfollowed ${entry.name}`);
    if (state.currentAnime?.id) {
      if (state.currentAnime.jwData && state.currentRichMeta) renderCinemaCastAndDetails(state.currentRichMeta);
      else if (!String(state.currentAnime.id).startsWith('jw:')) loadCharacters(state.currentAnime.id, state.charsPage);
    }
    if (state.view === 'library' && state.libraryTab === 'following') renderLibrary();
    if (state.view === 'profile') renderProfileView();
    return Boolean(res.data.following);
  } catch (err) {
    toast(err.message);
    return isFollowing(entry.id);
  }
}

function localProgressKey(profileId, animeId) {
  return `komadeck_prog_${profileId}_${animeId}`;
}

function saveLocalProgress(profileId, entry) {
  try {
    localStorage.setItem(localProgressKey(profileId, entry.animeId), JSON.stringify(entry));
  } catch { /* ignore quota */ }
}

function getLocalProgress(profileId, animeId) {
  try {
    const raw = localStorage.getItem(localProgressKey(profileId, animeId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let lastLocalSave = 0;
function buildProgressPayload(video) {
  if (!state.currentAnime?.id || !state.currentEpisode?.id) return null;
  const duration = Number(video?.duration) || 0;
  const currentTime = Number(video?.currentTime) || 0;
  if (currentTime < 1) return null;
  return {
    animeId: state.currentAnime.id,
    title: state.currentAnime.title,
    poster: state.currentAnime.poster,
    episodeId: state.currentEpisode.id,
    episodeNumber: state.currentEpisode.episodeNumber,
    episodeTitle: state.currentEpisode.title,
    audioType: state.audioType,
    currentTime,
    duration,
    completed: duration > 0 && currentTime / duration >= 0.9,
    updatedAt: Date.now(),
  };
}

function beaconProgress(video) {
  const p = activeProfile();
  const payload = buildProgressPayload(video);
  if (!p || !payload) return;
  saveLocalProgress(p.id, payload);
  p.progress[payload.animeId] = payload;
  try {
    const blob = new Blob([JSON.stringify(payload)], { type: 'text/plain' });
    navigator.sendBeacon(`/api/v2/profiles/${encodeURIComponent(p.id)}/progress`, blob);
  } catch { /* ignore */ }
}

async function toggleFavorite(show) {
  const p = activeProfile();
  if (!p || !show?.id) return;
  try {
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/favorite`, {
      method: 'POST',
      body: JSON.stringify({ id: show.id, title: show.title, poster: show.poster, type: show.type, episodes: show.episodes }),
    });
    p.favorites = res.data.favorites;
    toast(res.data.favorited ? 'Saved to Favorites' : 'Removed from Favorites');
    syncFavoriteButtons();
    renderFavoritesShelf();
    renderForYouShelf();
    if (state.view === 'library') renderLibrary();
  } catch (err) {
    toast(err.message);
  }
}

function syncFavoriteButtons() {
  if (!state.currentAnime?.id) return;
  const fav = isFavorited(state.currentAnime.id);
  els.watchFavBtn.classList.toggle('is-active', fav);
  els.watchFavLabel.textContent = fav ? 'Favorited' : 'Favorite';
}

async function saveWatchlistUpdate(anime, status, rating, note) {
  const p = activeProfile();
  if (!p || !anime?.id) return;
  try {
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/watchlist`, {
      method: 'POST',
      body: JSON.stringify({ id: anime.id, title: anime.title, poster: anime.poster, type: anime.type, episodes: anime.episodes, status, rating, note }),
    });
    p.watchlist = res.data.watchlist;
    toast(status === 'none' ? 'Removed from list' : `Saved to ${status.replace('_', ' ')}`);
  } catch (err) {
    toast(err.message);
  }
}

async function reportProgress(video, force = false) {
  const p = activeProfile();
  const payload = buildProgressPayload(video);
  if (!p || !payload) return;
  const now = Date.now();
  if (force || now - lastLocalSave >= 1000) {
    lastLocalSave = now;
    saveLocalProgress(p.id, payload);
    p.progress[payload.animeId] = payload;
  }
  if (!force && now - state.lastProgressSent < 4000) return;
  state.lastProgressSent = now;
  try {
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    p.progress = res.data.progress;
    p.history = res.data.history;
  } catch {
    /* local copy already persisted */
  }
}

function watchedEpisodeSet(animeId) {
  const set = new Set();
  for (const h of activeProfile()?.history || []) {
    if (h.animeId === animeId) set.add(h.episodeId);
  }
  return set;
}

function bindIntentPrefetch(node, fn) {
  let timer = null;
  node.addEventListener('mouseenter', () => {
    timer = setTimeout(fn, 110);
  });
  node.addEventListener('mouseleave', () => clearTimeout(timer));
  node.addEventListener('pointerdown', () => {
    clearTimeout(timer);
    fn();
  }, { passive: true });
}

const SVG_PLAY_TRI = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_INFO_CIRC = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="16" x2="12" y2="11.5"/><circle cx="12" cy="8" r="1" fill="currentColor" stroke="none"/></svg>';
const SVG_HEART = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';

/* ---------- Cards & Home Shelves ---------- */
function buildAnimeCard(item, rankLabel = null, opts = {}) {
  const isCinema = Boolean(opts.cinema);
  const card = el('div', `anime-card${isCinema ? ' is-cinema-poster' : ''}`);
  card.role = 'button';
  card.tabIndex = 0;

  const wrap = el('div', 'card-poster-wrap');
  wrap.appendChild(imgWithFallback(item.poster, 'card-poster', item.title || ''));

  if (typeof opts.matchPct === 'number') {
    wrap.appendChild(el('span', 'match-badge', `${opts.matchPct}%`));
  }
  if (rankLabel !== null && rankLabel !== undefined) {
    wrap.appendChild(el('span', 'card-rank', String(rankLabel).padStart(2, '0')));
  } else if (isCinema) {
    wrap.appendChild(el('span', 'card-k-stamp', 'K'));
  }

  const eps = item.episodes || {};
  if (eps.sub || eps.dub) {
    const badges = el('div', 'card-badges');
    if (eps.sub) badges.appendChild(el('span', '', `SUB ${eps.sub}`));
    if (eps.dub) badges.appendChild(el('span', '', `DUB ${eps.dub}`));
    wrap.appendChild(badges);
  }

  // Hover quick-detail veil with Play / Info / Favorite controls
  const hoverVeil = el('div', 'card-hover-veil');
  const veilActions = el('div', 'card-hover-actions');

  const playMini = el('button', 'card-act-btn is-primary');
  playMini.type = 'button';
  playMini.title = 'Play';
  playMini.setAttribute('aria-label', `Play ${item.title || 'show'}`);
  playMini.innerHTML = SVG_PLAY_TRI;
  playMini.addEventListener('click', e => {
    e.stopPropagation();
    if (item.id) openAnime(item.id);
  });

  const infoMini = el('button', 'card-act-btn');
  infoMini.type = 'button';
  infoMini.title = 'More Info';
  infoMini.setAttribute('aria-label', `More info about ${item.title || 'show'}`);
  infoMini.innerHTML = SVG_INFO_CIRC;
  infoMini.addEventListener('click', e => {
    e.stopPropagation();
    if (item.id) openShowPreviewModal(item.id, item);
  });

  const favMini = el('button', `card-act-btn${isFavorited(item.id) ? ' is-fav' : ''}`);
  favMini.type = 'button';
  favMini.title = isFavorited(item.id) ? 'Remove from Favorites' : 'Add to Favorites';
  favMini.setAttribute('aria-label', 'Favorite');
  favMini.innerHTML = SVG_HEART;
  favMini.addEventListener('click', async e => {
    e.stopPropagation();
    await toggleFavorite(item);
    favMini.classList.toggle('is-fav', isFavorited(item.id));
  });

  veilActions.append(playMini, infoMini, favMini);
  hoverVeil.appendChild(veilActions);
  if (isCinema) {
    hoverVeil.appendChild(el('div', 'card-veil-title', item.title || 'Untitled'));
    const subTxt = [item.type, item.duration].filter(Boolean).join(' · ');
    if (subTxt) hoverVeil.appendChild(el('div', 'card-veil-sub', subTxt));
  }
  wrap.appendChild(hoverVeil);
  card.appendChild(wrap);

  if (!isCinema) {
    card.appendChild(el('div', 'card-title', item.title || 'Untitled'));
    const subParts = [item.type, item.duration].filter(Boolean);
    if (subParts.length) card.appendChild(el('div', 'card-sub', subParts.join(' · ')));
  } else if (opts.reason) {
    card.appendChild(el('div', 'card-title', item.title || 'Untitled'));
    card.appendChild(el('div', 'card-reason', opts.reason));
  }

  if (item.id) bindIntentPrefetch(card, () => prefetchAnimeShow(item.id));
  const activate = () => item.id && openAnime(item.id);
  card.addEventListener('click', activate);
  card.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate();
    }
  });
  return card;
}

function renderContinueWatching() {
  const list = Object.values(activeProfile()?.progress || {}).sort((a, b) => b.updatedAt - a.updatedAt);
  els.continueSection.hidden = list.length === 0;
  els.continueRow.innerHTML = '';
  list.slice(0, 8).forEach(item => els.continueRow.appendChild(buildContinueCard(item)));
}

function buildContinueCard(item) {
  const card = el('div', 'continue-card');
  card.role = 'button';
  card.tabIndex = 0;
  card.appendChild(imgWithFallback(item.poster, 'continue-thumb', item.title));
  const body = el('div', 'continue-body');
  const top = el('div');
  top.appendChild(el('div', 'continue-title', item.title));
  top.appendChild(el('div', 'continue-meta', `EP ${item.episodeNumber} · ${item.audioType.toUpperCase()}`));
  body.appendChild(top);
  const bottom = el('div');
  const pct = item.duration > 0 ? Math.min(100, Math.round((item.currentTime / item.duration) * 100)) : 0;
  bottom.appendChild(el('div', 'continue-meta', item.duration > 0 ? `${formatTime(item.currentTime)} / ${formatTime(item.duration)}` : 'Resume'));
  const bar = el('div', 'progress-track');
  const fill = el('div', 'progress-fill');
  fill.style.width = `${pct}%`;
  bar.appendChild(fill);
  bottom.appendChild(bar);
  body.appendChild(bottom);
  card.appendChild(body);

  const rm = el('button', 'continue-remove', '×');
  rm.type = 'button';
  rm.title = 'Remove';
  rm.addEventListener('click', async e => {
    e.stopPropagation();
    const p = activeProfile();
    if (!p) return;
    await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/progress/${encodeURIComponent(item.animeId)}`, { method: 'DELETE' });
    delete p.progress[item.animeId];
    renderContinueWatching();
    if (state.view === 'library') renderLibrary();
  });
  card.appendChild(rm);

  const go = () => openAnime(item.animeId, { episodeId: item.episodeId, resumeTime: item.currentTime, audioType: item.audioType });
  bindIntentPrefetch(card, () => prefetchAnimeShow(item.animeId, {
    episodeId: item.episodeId,
    audioType: item.audioType,
    resumeTime: item.currentTime,
  }));
  card.addEventListener('click', go);
  card.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
  });
  return card;
}

function renderFavoritesShelf() {
  const favs = activeProfile()?.favorites || [];
  els.favoritesSection.hidden = favs.length === 0;
  els.favoritesRow.innerHTML = '';
  favs.forEach(item => {
    const node = String(item.id || '').startsWith('jw:')
      ? buildJwCard({ ...item, id: String(item.id).slice(3), type: /series|tv|show/i.test(item.type || '') ? 'SHOW' : 'MOVIE' }, { cinema: true })
      : buildAnimeCard(item, null, { cinema: true });
    els.favoritesRow.appendChild(node);
  });
}

/* ---------- Multi-Signal Taste & Recommendation Algorithm ---------- */
const META_INDEX_KEY = 'komadeck_meta_index_v1';

function loadMetaIndex() {
  try {
    const raw = localStorage.getItem(META_INDEX_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function recordTitleMeta(id, meta) {
  if (!id || !meta) return;
  try {
    const idx = loadMetaIndex();
    idx[id] = {
      title: meta.title || idx[id]?.title || '',
      genres: Array.isArray(meta.genres) && meta.genres.length ? meta.genres.map(g => String(g).toLowerCase()) : (idx[id]?.genres || []),
      type: meta.type || idx[id]?.type || '',
      year: Number(meta.year) || idx[id]?.year || 0,
      score: Number(meta.score) || idx[id]?.score || 0,
      kind: meta.kind || idx[id]?.kind || (String(id).startsWith('jw:') ? 'jw' : 'anime'),
      cast: Array.isArray(meta.cast) && meta.cast.length ? meta.cast.slice(0, 12).map(n => String(n).toLowerCase()) : (idx[id]?.cast || []),
      updatedAt: Date.now(),
    };
    const keys = Object.keys(idx);
    if (keys.length > 220) {
      keys.sort((a, b) => (idx[a].updatedAt || 0) - (idx[b].updatedAt || 0));
      for (let i = 0; i < keys.length - 200; i++) delete idx[keys[i]];
    }
    localStorage.setItem(META_INDEX_KEY, JSON.stringify(idx));
  } catch { /* ignore quota */ }
}

function normalizeGenreLabel(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'action & adventure') return 'action';
  if (s === 'mystery & thriller') return 'thriller';
  if (s === 'war & military') return 'war';
  if (s === 'reality tv') return 'reality';
  if (s === 'music & musical') return 'music';
  if (s === 'science fiction' || s === 'sci-fi') return 'sci-fi';
  return s;
}

function prettyGenre(g) {
  if (!g) return '';
  if (g === 'sci-fi') return 'Sci-Fi';
  return g.replace(/\b\w/g, ch => ch.toUpperCase());
}

function computeTasteProfile() {
  const p = activeProfile();
  const metaIdx = loadMetaIndex();
  const genreWeights = new Map();
  const castWeights = new Map();
  const seenIds = new Set();
  const likedAnchors = []; // { id, title, genres, weight }
  let jwAffinity = 0;
  let animeAffinity = 0;
  let movieAffinity = 0;
  let seriesAffinity = 0;
  let totalSignals = 0;
  const now = Date.now();
  const HALF_LIFE_MS = 14 * 86400 * 1000;

  const addGenres = (genres, w) => {
    for (const raw of genres || []) {
      const g = normalizeGenreLabel(raw);
      if (!g) continue;
      genreWeights.set(g, (genreWeights.get(g) || 0) + w);
    }
  };
  const addMetaSignal = (id, title, baseWeight, timestamp) => {
    const recency = timestamp ? Math.exp(-Math.max(0, now - timestamp) / HALF_LIFE_MS) : 0.7;
    const w = baseWeight * (0.45 + 0.55 * recency);
    const meta = metaIdx[id];
    const isJw = String(id).startsWith('jw:');
    if (isJw) jwAffinity += w;
    else animeAffinity += w;
    if (meta) {
      if (meta.genres?.length) {
        addGenres(meta.genres, w);
        if (baseWeight >= 1.5 && title) likedAnchors.push({ id, title, genres: new Set(meta.genres.map(normalizeGenreLabel)), weight: w });
      }
      if (/movie|film/i.test(meta.type || '')) movieAffinity += w;
      else if (meta.type) seriesAffinity += w;
      for (const cName of meta.cast || []) {
        castWeights.set(cName, (castWeights.get(cName) || 0) + w * 0.45);
      }
    }
    totalSignals++;
  };

  if (p) {
    if (p.favoriteGenre) {
      addGenres([p.favoriteGenre], 2.4);
      totalSignals++;
    }
    for (const fav of p.favorites || []) {
      seenIds.add(fav.id);
      addMetaSignal(fav.id, fav.title, 3.2, fav.addedAt);
    }
    for (const prog of Object.values(p.progress || {})) {
      seenIds.add(prog.animeId);
      const ratio = prog.duration > 0 ? prog.currentTime / prog.duration : 0.35;
      const w = prog.completed || ratio >= 0.8 ? 2.5 : ratio >= 0.15 ? 1.8 : 0.9;
      addMetaSignal(prog.animeId, prog.title, w, prog.updatedAt);
    }
    for (const wl of Object.values(p.watchlist || {})) {
      seenIds.add(wl.id);
      if (typeof wl.rating === 'number') {
        const rw = (wl.rating - 5) * 0.75;
        addMetaSignal(wl.id, wl.title, rw, wl.updatedAt);
      } else if (wl.status === 'completed') {
        addMetaSignal(wl.id, wl.title, 2.2, wl.updatedAt);
      } else if (wl.status === 'dropped') {
        addMetaSignal(wl.id, wl.title, -1.2, wl.updatedAt);
      } else if (wl.status === 'watching' || wl.status === 'plan') {
        addMetaSignal(wl.id, wl.title, 1.3, wl.updatedAt);
      }
    }
    for (const f of p.following || []) {
      if (f.name) castWeights.set(String(f.name).toLowerCase(), (castWeights.get(String(f.name).toLowerCase()) || 0) + 1.4);
      totalSignals++;
    }
  }

  const topGenres = [...genreWeights.entries()]
    .filter(([, w]) => w > 0.1)
    .sort((a, b) => b[1] - a[1]);
  const maxGenreW = topGenres[0]?.[1] || 1;
  likedAnchors.sort((a, b) => b.weight - a.weight);

  return {
    genreWeights,
    castWeights,
    topGenres: topGenres.slice(0, 6).map(([name, w]) => ({ name, weight: w, pct: Math.round((w / maxGenreW) * 100) })),
    seenIds,
    likedAnchors,
    jwAffinity,
    animeAffinity,
    movieAffinity,
    seriesAffinity,
    totalSignals,
  };
}

function scoreCandidate(cand, taste, mode = state.algoMode || 'balanced') {
  const isJw = cand.kind === 'jw';
  const rawScore = isJw
    ? ((Number(cand.item.imdbScore) || Number(cand.item.tmdbScore) || 0) * 0.7 + (Number(cand.item.tomatometer) || 0) * 0.03)
    : (Number(cand.item.MAL_score) || 7.2);
  const qualityNorm = Math.max(0.2, Math.min(1, rawScore / 10));
  const year = Number(cand.item.releaseYear || String(cand.item.aired || '').match(/\b(19|20)\d{2}\b/)?.[0] || 0);
  const curYear = new Date().getFullYear();
  const freshnessNorm = year ? Math.max(0, Math.min(1, 1 - (curYear - year) / 14)) : 0.45;
  const popRank = Number(cand.popRank) || 12;
  const popNorm = Math.max(0, Math.min(1, 1 - (popRank - 1) / 30));

  const genres = (cand.item.genres || []).map(normalizeGenreLabel).filter(Boolean);
  let genreScore = 0;
  const matchedGenres = [];
  for (const g of genres) {
    const w = taste.genreWeights.get(g) || 0;
    if (w > 0) {
      genreScore += w;
      matchedGenres.push(g);
    }
  }
  const topW = taste.topGenres[0]?.weight || 1;
  const genreNorm = genres.length ? Math.min(1, genreScore / Math.max(1.5, topW * 1.4)) : 0.35;

  // Format & catalog affinity
  const isMovie = /movie|film/i.test(cand.item.type || '');
  const kindBias =
    taste.jwAffinity + taste.animeAffinity > 0
      ? isJw
        ? taste.jwAffinity / (taste.jwAffinity + taste.animeAffinity)
        : taste.animeAffinity / (taste.jwAffinity + taste.animeAffinity)
      : 0.5;
  const fmtBias =
    taste.movieAffinity + taste.seriesAffinity > 0
      ? isMovie
        ? taste.movieAffinity / (taste.movieAffinity + taste.seriesAffinity)
        : taste.seriesAffinity / (taste.movieAffinity + taste.seriesAffinity)
      : 0.5;

  // Audio bonus for anime matching defaultAudio
  const prefAudio = getSettings().defaultAudio || 'sub';
  const audioBonus = !isJw && cand.item.episodes?.[prefAudio] ? 0.08 : 0;

  let total = 0;
  if (mode === 'rated') {
    total = qualityNorm * 0.62 + genreNorm * 0.24 + freshnessNorm * 0.06 + kindBias * 0.08;
  } else if (mode === 'discovery') {
    total = genreNorm * 0.42 + qualityNorm * 0.30 + (1 - popNorm) * 0.22 + fmtBias * 0.06;
  } else if (mode === 'fresh') {
    total = freshnessNorm * 0.52 + genreNorm * 0.28 + qualityNorm * 0.14 + kindBias * 0.06;
  } else {
    total = genreNorm * 0.44 + qualityNorm * 0.25 + freshnessNorm * 0.10 + popNorm * 0.08 + kindBias * 0.07 + fmtBias * 0.06 + audioBonus;
  }

  const seenPenalty = taste.seenIds.has(cand.id) ? 0.32 : 0;
  const finalScore = Math.max(0.05, total - seenPenalty);
  const matchPct = Math.max(58, Math.min(99, Math.round(56 + Math.min(1, total) * 43)));

  // Pick crisp human-readable explanation
  let reason = '';
  const anchor = taste.likedAnchors.find(a => a.id !== cand.id && genres.some(g => a.genres.has(g)));
  if (mode === 'discovery' && popNorm < 0.65 && qualityNorm >= 0.72) {
    reason = `Hidden gem · ${rawScore.toFixed(1)} score`;
  } else if (mode === 'fresh' && year >= curYear - 1) {
    reason = `New ${year}${matchedGenres[0] ? ` · ${prettyGenre(matchedGenres[0])}` : ''}`;
  } else if (matchedGenres.length >= 2) {
    reason = `${prettyGenre(matchedGenres[0])} · ${prettyGenre(matchedGenres[1])}`;
  } else if (anchor) {
    reason = `Because you watched ${anchor.title.slice(0, 22)}`;
  } else if (matchedGenres[0]) {
    reason = `Matches ${prettyGenre(matchedGenres[0])}`;
  } else if (rawScore >= 8) {
    reason = `Critically acclaimed (${rawScore.toFixed(1)})`;
  } else if (isJw && cand.item.imdbScore) {
    reason = `IMDb ★ ${Number(cand.item.imdbScore).toFixed(1)}${year ? ` · ${year}` : ''}`;
  } else {
    reason = year ? `Trending · ${year}` : 'Popular pick';
  }

  return { ...cand, score: finalScore, matchPct, reason };
}

function renderForYouShelf() {
  if (!els.forYouSection || !els.forYouRow) return;
  const pool = [];
  const seenKey = new Set();
  const pushCand = (kind, item, popRank) => {
    if (!item?.id) return;
    const id = kind === 'jw' ? `jw:${item.id}` : item.id;
    if (seenKey.has(id)) return;
    seenKey.add(id);
    pool.push({ kind, id, item, popRank });
  };
  (state.jwHomeItems || []).forEach((it, i) => pushCand('jw', it, i + 1));
  (state.jwItems || []).forEach((it, i) => pushCand('jw', it, i + 6));
  (state.home?.mostPopular || []).forEach((it, i) => pushCand('anime', it, i + 1));
  (state.home?.topAiring || []).forEach((it, i) => pushCand('anime', it, i + 5));
  (state.moviesItems || []).forEach((it, i) => pushCand('anime', it, i + 8));

  if (pool.length < 4) {
    els.forYouSection.hidden = true;
    return;
  }

  const taste = computeTasteProfile();
  const scored = pool.map(c => scoreCandidate(c, taste, state.algoMode)).sort((a, b) => b.score - a.score);

  // Interleave Movies/TV and Anime subtly while preserving top scores so feed stays rich
  const jwList = scored.filter(x => x.kind === 'jw');
  const anList = scored.filter(x => x.kind === 'anime');
  const picks = [];
  for (let i = 0; i < Math.max(jwList.length, anList.length) && picks.length < 16; i++) {
    if (jwList[i]) picks.push(jwList[i]);
    if (anList[i]) picks.push(anList[i]);
  }
  picks.sort((a, b) => b.score - a.score);

  const modeLbl = {
    balanced: 'Balanced',
    rated: 'Highest Rated',
    discovery: 'Hidden Gems',
    fresh: 'Fresh Releases',
  }[state.algoMode] || 'Balanced';
  els.forYouSection.hidden = false;
  els.forYouMeta.textContent = taste.topGenres.length
    ? `${modeLbl} · Top: ${taste.topGenres.slice(0, 3).map(g => prettyGenre(g.name)).join(', ')}`
    : `${modeLbl} · ${taste.totalSignals} profile signal${taste.totalSignals === 1 ? '' : 's'}`;

  if (els.algoSignalSummary) {
    const p = activeProfile();
    els.algoSignalSummary.textContent = `${Object.keys(p?.progress || {}).length} watched · ${(p?.favorites || []).length} favs · ${(p?.following || []).length} following`;
  }
  if (els.algoModes) {
    els.algoModes.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('is-active', b.dataset.algoMode === state.algoMode));
  }
  if (els.algoGenresBars) {
    els.algoGenresBars.innerHTML = '';
    if (!taste.topGenres.length) {
      els.algoGenresBars.appendChild(el('div', 'section-meta', 'Watch, rate, or favorite a few titles to sharpen your genre weights.'));
    } else {
      taste.topGenres.forEach(g => {
        const row = el('div', 'algo-bar-row');
        const head = el('div', 'algo-bar-head');
        head.append(el('span', '', prettyGenre(g.name)), el('span', '', `${g.pct}%`));
        const track = el('div', 'algo-bar-track');
        const fill = el('div', 'algo-bar-fill');
        fill.style.width = `${g.pct}%`;
        track.appendChild(fill);
        row.append(head, track);
        els.algoGenresBars.appendChild(row);
      });
    }
  }

  els.forYouRow.innerHTML = '';
  picks.slice(0, 14).forEach(cand => {
    const node = cand.kind === 'jw'
      ? buildJwCard(cand.item, { cinema: true, matchPct: cand.matchPct, reason: cand.reason })
      : buildAnimeCard(cand.item, null, { cinema: true, matchPct: cand.matchPct, reason: cand.reason });
    els.forYouRow.appendChild(node);
  });
}

async function loadHome() {
  try {
    showAlert('');
    const json = await apiFetch('/api/v2/home');
    state.home = json.data;
    state.airingItems = [...(state.home.topAiring || [])];
    state.popularItems = [...(state.home.mostPopular || [])];
    renderSpotlight();
    renderTrending();
    renderForYouShelf();
    renderUpdated();
    renderGrid(els.airingGrid, state.airingItems);
    renderGrid(els.popularGrid, state.popularItems);
    if (state.home.spotlight?.length > 1 || state.jwHomeItems?.length > 0) {
      clearInterval(state.spotlightTimer);
      state.spotlightTimer = setInterval(() => {
        if (!document.hidden && !els.discoverView.hidden && els.welcomeGate.hidden && !els.heroSection.matches(':hover, :focus-within')) {
          const totalSlides = Math.min(getCombinedSpotlightList().length, 8);
          if (totalSlides > 1) {
            state.spotlightIndex = (state.spotlightIndex + 1) % totalSlides;
            renderSpotlight();
          }
        }
      }, 9500);
    }
  } catch (err) {
    els.heroSection.innerHTML = '';
    els.heroSection.appendChild(el('div', 'hero-skeleton', `Could not load feed: ${err.message}`));
    showAlert(err.message);
  }
}

function renderGrid(container, list) {
  container.innerHTML = '';
  list.forEach(item => container.appendChild(buildAnimeCard(item)));
}

async function loadMoreCategory(category, pageKey, listKey, gridEl, btnEl) {
  const nextPage = state[pageKey] + 1;
  btnEl.disabled = true;
  btnEl.textContent = 'Loading...';
  try {
    const res = await apiFetch(`/api/v2/animes/${category}?page=${nextPage}`);
    const items = res.data?.response || [];
    if (items.length) {
      state[pageKey] = nextPage;
      state[listKey] = [...state[listKey], ...items];
      renderGrid(gridEl, state[listKey]);
    }
    btnEl.textContent = res.data?.pageInfo?.hasNextPage === false ? 'All loaded' : 'Load more';
    btnEl.disabled = res.data?.pageInfo?.hasNextPage === false;
  } catch {
    btnEl.textContent = 'Load more';
    btnEl.disabled = false;
  }
}

async function loadMoviesInitial() {
  try {
    const res = await apiFetch('/api/v2/animes/movie?page=1');
    state.moviesItems = res.data?.response || [];
    renderGrid(els.moviesGrid, state.moviesItems);
  } catch {
    els.moviesGrid.innerHTML = '';
    els.moviesGrid.appendChild(el('div', 'empty-state', 'Movies unavailable right now.'));
  }
}

function getCombinedSpotlightList() {
  const animeSlides = (state.home?.spotlight || []).slice(0, 5).map(item => ({ kind: 'anime', item }));
  const jwSlides = (state.jwHomeItems || [])
    .filter(item => item?.id && item?.backdrops?.length)
    .slice(0, 4)
    .map(item => ({ kind: 'jw', item }));
  const merged = [];
  const maxLen = Math.max(animeSlides.length, jwSlides.length);
  for (let i = 0; i < maxLen; i++) {
    if (animeSlides[i]) merged.push(animeSlides[i]);
    if (jwSlides[i]) merged.push(jwSlides[i]);
  }
  return merged.slice(0, 8);
}

function renderSpotlight() {
  const list = getCombinedSpotlightList();
  els.heroSection.innerHTML = '';
  if (!list.length) return;
  const count = list.length;
  const entry = list[state.spotlightIndex % count];
  const isJw = entry.kind === 'jw';
  const item = entry.item;

  const heroPoster = isJw ? ((item.backdrops && item.backdrops[0]) || item.poster) : item.poster;
  if (heroPoster) {
    els.heroSection.appendChild(imgWithFallback(heroPoster, 'hero-backdrop', '', { eager: true }));
  }
  els.heroSection.appendChild(el('div', 'hero-scrim'));

  const content = el('div', 'hero-content');

  // Tracked Cinema Series Lockup ("[▪] SERIES" / "[▪] FILM")
  const lockup = el('div', 'hero-k-lockup');
  lockup.appendChild(el('span', 'hero-k-mark'));
  const kindLabel = isJw
    ? (item.type === 'SHOW' ? 'TV SERIES' : 'FEATURE FILM')
    : (String(item.type || '').toUpperCase() === 'MOVIE'
      ? 'FILM'
      : String(item.type || '').toUpperCase() === 'OVA'
        ? 'OVA'
        : 'SERIES');
  lockup.appendChild(el('span', 'hero-k-text', kindLabel));
  lockup.appendChild(el('span', 'hero-k-rank', isJw ? `Featured · ${state.jwCountry}` : (item.rank ? `#${item.rank} Spotlight` : 'Spotlight')));
  content.appendChild(lockup);

  content.appendChild(el('h1', 'hero-title', item.title || 'Untitled'));

  // Crisp subtle inline telemetry line
  const teleParts = isJw
    ? [
        item.imdbScore ? `IMDb ★ ${Number(item.imdbScore).toFixed(1)}` : null,
        item.tomatometer ? `RT ${item.tomatometer}%` : null,
        item.releaseYear ? String(item.releaseYear) : null,
        item.certification || null,
        item.runtime ? `${item.runtime}m` : null,
      ].filter(Boolean)
    : [
        item.aired,
        item.type,
        item.duration,
        item.episodes?.sub ? `SUB ${item.episodes.sub}` : null,
        item.episodes?.dub ? `DUB ${item.episodes.dub}` : null,
        item.quality,
      ].filter(Boolean);
  if (teleParts.length) {
    const tele = el('div', 'hero-telemetry');
    teleParts.forEach(part => tele.appendChild(el('span', '', part)));
    content.appendChild(tele);
  }

  if (item.synopsis) {
    const cleanSyn = String(item.synopsis)
      .replace(/\(Source:[^)]+\)/gi, '')
      .replace(/\[Written by[^\]]+\]/gi, '')
      .replace(/\bNote:\s*[\s\S]*$/i, '')
      .replace(/\n+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    content.appendChild(el('p', 'hero-synopsis', cleanSyn));
  }

  const actions = el('div', 'hero-actions');
  const playBtn = el('button', 'btn-hero-play');
  playBtn.type = 'button';
  playBtn.innerHTML = `${SVG_PLAY_TRI}<span>Play</span>`;
  playBtn.addEventListener('click', () => (isJw ? openJwWatchById(item.id, { stub: item }) : openAnime(item.id)));
  if (!isJw) bindIntentPrefetch(playBtn, () => prefetchAnimeShow(item.id));

  const infoBtn = el('button', 'btn-hero-info');
  infoBtn.type = 'button';
  infoBtn.innerHTML = `${SVG_INFO_CIRC}<span>More Info</span>`;
  infoBtn.addEventListener('click', () => (isJw ? openJwDetailModal(item.id, item) : openShowPreviewModal(item.id, item)));
  if (!isJw) bindIntentPrefetch(infoBtn, () => prefetchAnimeShow(item.id));

  const favKey = isJw ? `jw:${item.id}` : item.id;
  const favStub = isJw ? { id: favKey, title: item.title, poster: item.poster, type: item.type === 'SHOW' ? 'TV Series' : 'Movie' } : item;
  const favState = isFavorited(favKey);
  const favBtn = el('button', `btn-hero-circle${favState ? ' is-active' : ''}`, favState ? '✓' : '+');
  favBtn.type = 'button';
  favBtn.title = favState ? 'Favorited' : 'Add to Favorites';
  favBtn.setAttribute('aria-label', favBtn.title);
  favBtn.addEventListener('click', async () => {
    await toggleFavorite(favStub);
    renderSpotlight();
  });

  actions.append(playBtn, infoBtn, favBtn);
  content.appendChild(actions);
  els.heroSection.appendChild(content);

  if (count > 1) {
    const navWrap = el('div', 'hero-slide-controls');
    const prev = el('button', 'hero-arrow is-prev', '‹');
    prev.type = 'button';
    prev.setAttribute('aria-label', 'Previous slide');
    prev.addEventListener('click', () => {
      state.spotlightIndex = (state.spotlightIndex - 1 + count) % count;
      renderSpotlight();
    });
    const next = el('button', 'hero-arrow is-next', '›');
    next.type = 'button';
    next.setAttribute('aria-label', 'Next slide');
    next.addEventListener('click', () => {
      state.spotlightIndex = (state.spotlightIndex + 1) % count;
      renderSpotlight();
    });
    const dots = el('div', 'hero-dots');
    for (let i = 0; i < count; i++) {
      const d = el('button', `hero-dot${i === state.spotlightIndex ? ' is-active' : ''}`);
      d.type = 'button';
      d.setAttribute('aria-label', `Slide ${i + 1}`);
      d.addEventListener('click', () => {
        state.spotlightIndex = i;
        renderSpotlight();
      });
      dots.appendChild(d);
    }
    navWrap.append(prev, dots, next);
    els.heroSection.appendChild(navWrap);
  }
}

function renderTrending() {
  const animeList = state.home?.trending || [];
  const jwList = (state.jwHomeItems || []).slice(0, 12);
  const maxLen = Math.max(animeList.length, jwList.length);
  els.trendingSection.hidden = animeList.length === 0 && jwList.length === 0;
  els.trendingRow.innerHTML = '';
  for (let i = 0; i < maxLen; i++) {
    if (animeList[i]) els.trendingRow.appendChild(buildAnimeCard(animeList[i], animeList[i].rank, { cinema: true }));
    if (jwList[i]) els.trendingRow.appendChild(buildJwCard(jwList[i], { cinema: true }));
  }
}

function renderUpdated() {
  const list = state.home?.newAdded || state.home?.latestEpisode || [];
  els.updatedSection.hidden = list.length === 0;
  els.updatedRow.innerHTML = '';
  list.forEach(item => els.updatedRow.appendChild(buildAnimeCard(item, null, { cinema: true })));
}

async function loadSchedule() {
  try {
    const res = await apiFetch('/api/v2/schedules');
    state.scheduleData = res.data || {};
    state.scheduleDay = Object.keys(state.scheduleData)[0] || null;
    renderSchedule();
  } catch {
    els.scheduleList.innerHTML = '';
    els.scheduleList.appendChild(el('div', 'empty-state', 'Schedule unavailable.'));
  }
}

function renderSchedule() {
  const data = state.scheduleData || {};
  els.scheduleDayTabs.innerHTML = '';
  Object.keys(data).forEach(day => {
    const label = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
    const btn = el('button', `btn-outline${day === state.scheduleDay ? ' is-active' : ''}`, label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      state.scheduleDay = day;
      renderSchedule();
    });
    els.scheduleDayTabs.appendChild(btn);
  });

  const shows = data[state.scheduleDay] || [];
  els.scheduleList.innerHTML = '';
  if (!shows.length) {
    els.scheduleList.appendChild(el('div', 'empty-state', 'Nothing scheduled.'));
    return;
  }
  shows.slice(0, 18).forEach(show => {
    const btn = el('button', 'schedule-item');
    btn.type = 'button';
    btn.appendChild(el('span', 'schedule-time', show.time || '--:--'));
    btn.appendChild(el('span', 'schedule-title', show.title || 'Untitled'));
    btn.appendChild(el('span', 'schedule-ep', show.episode ? `EP ${show.episode}` : ''));
    btn.addEventListener('click', () => show.id && openAnime(show.id));
    els.scheduleList.appendChild(btn);
  });
}

async function loadNews(page = 1) {
  const seq = ++state.newsSeq;
  state.newsPage = page;
  els.newsPageLabel.textContent = `Page ${page}`;
  els.newsPrevBtn.disabled = page <= 1;
  try {
    const res = await apiFetch(`/api/v2/news?page=${page}`);
    if (seq !== state.newsSeq) return;
    const items = res.data?.news || [];
    els.newsGrid.innerHTML = '';
    items.slice(0, 8).forEach(n => {
      const card = el('a', 'news-card');
      const link = newsHref(n.url);
      if (link) { card.href = link; card.target = '_blank'; card.rel = 'noopener noreferrer'; }
      const thumbWrap = el('div', 'news-thumb-wrap');
      if (n.thumbnail) {
        thumbWrap.appendChild(
          imgWithFallback(n.thumbnail, 'news-thumb', n.title || '', { eager: true, forceProxy: true })
        );
      } else {
        thumbWrap.appendChild(imgWithFallback('', 'news-thumb', n.title || ''));
      }
      card.appendChild(thumbWrap);
      const body = el('div', 'news-body');
      const metaRow = el('div', 'news-meta-row');
      metaRow.appendChild(el('span', 'news-source', 'ANN'));
      if (n.uploadedAt) metaRow.appendChild(el('span', 'news-date', n.uploadedAt));
      body.appendChild(metaRow);
      body.appendChild(el('h3', 'news-title', n.title || 'Untitled'));
      if (n.description) body.appendChild(el('p', 'news-desc', n.description));
      card.appendChild(body);
      els.newsGrid.appendChild(card);
    });
  } catch {
    els.newsGrid.innerHTML = '';
    els.newsGrid.appendChild(el('div', 'empty-state', 'News unavailable.'));
  }
}

/* ---------- JustWatch Movies & TV Hub ---------- */
function formatVotes(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K`;
  return v > 0 ? String(v) : '';
}

function buildJwCard(item, opts = {}) {
  const isCinema = Boolean(opts.cinema);
  const card = el('div', `anime-card${isCinema ? ' is-cinema-poster' : ''}`);
  card.role = 'button';
  card.tabIndex = 0;

  const wrap = el('div', 'card-poster-wrap');
  wrap.appendChild(imgWithFallback(item.poster, 'card-poster', item.title || ''));

  if (typeof opts.matchPct === 'number') {
    wrap.appendChild(el('span', 'match-badge', `${opts.matchPct}%`));
  }
  if (item.imdbScore) {
    wrap.appendChild(el('span', 'jw-imdb-badge', `★ ${Number(item.imdbScore).toFixed(1)}`));
  }

  const badges = el('div', 'card-badges');
  badges.appendChild(el('span', '', item.type === 'SHOW' ? 'TV' : 'FILM'));
  if (item.releaseYear) badges.appendChild(el('span', '', String(item.releaseYear)));
  wrap.appendChild(badges);

  const veil = el('div', 'card-hover-veil');
  const flatOffers = (item.offers || []).filter(o => o.monetizationType === 'FLATRATE' || o.monetizationType === 'FREE' || o.monetizationType === 'ADS');
  if (flatOffers.length) {
    const provs = el('div', 'jw-card-provs');
    flatOffers.slice(0, 4).forEach(o => {
      if (o.providerIcon) provs.appendChild(imgWithFallback(o.providerIcon, '', o.providerName));
    });
    veil.appendChild(provs);
  }
  veil.appendChild(el('div', 'card-veil-title', item.title || 'Untitled'));
  const subTxt = [
    item.type === 'SHOW' ? 'TV Show' : 'Movie',
    item.releaseYear,
    item.imdbScore ? `IMDb ${Number(item.imdbScore).toFixed(1)}` : null,
  ].filter(Boolean).join(' · ');
  veil.appendChild(el('div', 'card-veil-sub', subTxt));
  wrap.appendChild(veil);
  card.appendChild(wrap);

  if (!isCinema) {
    card.appendChild(el('div', 'card-title', item.title || 'Untitled'));
    const subParts = [item.type === 'SHOW' ? 'TV Show' : 'Movie', item.releaseYear, item.runtime ? `${item.runtime}m` : null].filter(Boolean);
    if (subParts.length) card.appendChild(el('div', 'card-sub', subParts.join(' · ')));
  } else if (opts.reason) {
    card.appendChild(el('div', 'card-title', item.title || 'Untitled'));
    card.appendChild(el('div', 'card-reason', opts.reason));
  }

  const open = () => item.id && openJwWatchById(item.id, { stub: item });
  card.addEventListener('click', open);
  card.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });
  return card;
}

function renderJwHero(item) {
  els.jwHeroSection.innerHTML = '';
  if (!item) return;
  const bg = (item.backdrops && item.backdrops[0]) || item.poster;
  if (bg) els.jwHeroSection.appendChild(imgWithFallback(bg, 'hero-backdrop', '', { eager: true }));
  els.jwHeroSection.appendChild(el('div', 'hero-scrim'));

  const content = el('div', 'hero-content');
  const lk = el('div', 'hero-k-lockup');
  lk.appendChild(el('span', 'hero-k-mark'));
  lk.appendChild(el('span', 'hero-k-text', item.type === 'SHOW' ? 'TV SERIES' : 'FEATURE FILM'));
  lk.appendChild(el('span', 'hero-k-rank', `JustWatch · ${state.jwCountry}`));
  content.appendChild(lk);

  content.appendChild(el('h1', 'hero-title', item.title || 'Untitled'));

  const tele = el('div', 'hero-telemetry');
  [
    item.imdbScore ? `IMDb ★ ${Number(item.imdbScore).toFixed(1)}` : null,
    item.tomatometer ? `RT ${item.tomatometer}%` : null,
    item.releaseYear ? String(item.releaseYear) : null,
    item.certification || null,
    item.runtime ? `${item.runtime}m` : null,
  ].filter(Boolean).forEach(p => tele.appendChild(el('span', '', p)));
  content.appendChild(tele);

  if (item.synopsis) content.appendChild(el('p', 'hero-synopsis', item.synopsis));

  const streamOffers = (item.offers || []).filter(o => o.monetizationType === 'FLATRATE' || o.monetizationType === 'FREE');
  if (streamOffers.length) {
    const row = el('div', 'jw-hero-offers');
    streamOffers.slice(0, 4).forEach(o => {
      const a = el('a', 'jw-hero-offer-chip');
      const u = safeUrl(o.url);
      if (u) { a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      if (o.providerIcon) a.appendChild(imgWithFallback(o.providerIcon, '', o.providerName));
      a.appendChild(el('span', '', o.providerName));
      row.appendChild(a);
    });
    content.appendChild(row);
  }

  const actions = el('div', 'hero-actions');
  const playBtn = el('button', 'btn-hero-play');
  playBtn.type = 'button';
  playBtn.innerHTML = `${SVG_PLAY_TRI}<span>Play</span>`;
  playBtn.addEventListener('click', () => openJwWatchById(item.id, { stub: item }));
  const detBtn = el('button', 'btn-hero-info');
  detBtn.type = 'button';
  detBtn.innerHTML = `${SVG_INFO_CIRC}<span>Details &amp; Where to Watch</span>`;
  detBtn.addEventListener('click', () => openJwDetailModal(item.id, item));
  actions.append(playBtn, detBtn);
  content.appendChild(actions);

  els.jwHeroSection.appendChild(content);
}

async function loadJwHomeShelf() {
  try {
    const res = await apiFetch(`/api/v2/jw/popular?country=${encodeURIComponent(state.jwCountry)}&type=ALL&count=20`);
    const items = res.data?.items || [];
    state.jwHomeItems = items;
    els.jwHomeSection.hidden = items.length === 0;
    els.jwHomeRow.innerHTML = '';
    items.slice(0, 14).forEach(item => els.jwHomeRow.appendChild(buildJwCard(item, { cinema: true })));
    if (state.home) {
      renderSpotlight();
      renderTrending();
      renderForYouShelf();
    }
  } catch {
    els.jwHomeSection.hidden = true;
  }
}

async function loadJwProviders() {
  try {
    const res = await apiFetch(`/api/v2/jw/providers?country=${encodeURIComponent(state.jwCountry)}`);
    state.jwProviders = res.data?.providers || [];
    renderJwProviderBar();
  } catch {
    state.jwProviders = [];
    els.jwProviderBar.innerHTML = '';
  }
}

function renderJwProviderBar() {
  els.jwProviderBar.innerHTML = '';
  const allBtn = el('button', `jw-provider-pill is-all${!state.jwProvider ? ' is-active' : ''}`, 'All Services');
  allBtn.type = 'button';
  allBtn.addEventListener('click', () => {
    state.jwProvider = '';
    renderJwProviderBar();
    loadJwCatalog(true);
  });
  els.jwProviderBar.appendChild(allBtn);

  state.jwProviders.forEach(p => {
    const btn = el('button', `jw-provider-pill${state.jwProvider === p.shortName ? ' is-active' : ''}`);
    btn.type = 'button';
    if (p.icon) btn.appendChild(imgWithFallback(p.icon, '', p.name));
    btn.appendChild(el('span', '', p.name));
    btn.addEventListener('click', () => {
      state.jwProvider = state.jwProvider === p.shortName ? '' : p.shortName;
      renderJwProviderBar();
      loadJwCatalog(true);
    });
    els.jwProviderBar.appendChild(btn);
  });
}

async function loadJwCatalog(reset = true) {
  const seq = ++state.jwCatalogSeq;
  const offset = reset ? 0 : state.jwItems.length;
  const count = 20;
  if (reset) {
    els.jwGrid.innerHTML = '';
    els.jwGrid.appendChild(el('div', 'empty-state', 'Loading JustWatch catalog...'));
    els.jwLoadMoreBtn.hidden = true;
  } else {
    els.jwLoadMoreBtn.disabled = true;
    els.jwLoadMoreBtn.textContent = 'Loading...';
  }

  const params = new URLSearchParams({
    country: state.jwCountry,
    type: state.jwType,
    count: String(count),
    offset: String(offset),
  });
  if (state.jwProvider) params.set('provider', state.jwProvider);

  const isSearch = Boolean(state.jwQuery);
  const endpoint = isSearch
    ? `/api/v2/jw/search?q=${encodeURIComponent(state.jwQuery)}&${params.toString()}`
    : `/api/v2/jw/popular?${params.toString()}`;

  try {
    const res = await apiFetch(endpoint);
    if (seq !== state.jwCatalogSeq) return;
    const items = res.data?.items || [];
    state.jwItems = reset ? items : [...state.jwItems, ...items];
    state.jwLoaded = true;

    const typeLbl = state.jwType === 'MOVIE' ? 'Movies' : state.jwType === 'SHOW' ? 'TV Shows' : 'Movies & TV';
    const provObj = state.jwProviders.find(p => p.shortName === state.jwProvider);
    els.jwGridTitle.textContent = isSearch
      ? `Results for "${state.jwQuery}"`
      : `Popular ${typeLbl}${provObj ? ` on ${provObj.name}` : ''}`;
    els.jwGridMeta.textContent = `JustWatch · ${state.jwCountry} · ${state.jwItems.length} titles`;
    els.jwClearSearchBtn.hidden = !isSearch;

    if (reset && state.jwItems.length) {
      const heroPick = state.jwItems.find(x => x.backdrops?.length) || state.jwItems[0];
      renderJwHero(heroPick);
    }

    els.jwGrid.innerHTML = '';
    if (!state.jwItems.length) {
      els.jwGrid.appendChild(el('div', 'empty-state', 'No matching titles found on JustWatch for these filters.'));
      els.jwLoadMoreBtn.hidden = true;
      return;
    }
    state.jwItems.forEach(item => els.jwGrid.appendChild(buildJwCard(item)));
    els.jwLoadMoreBtn.hidden = items.length < count;
    els.jwLoadMoreBtn.disabled = false;
    els.jwLoadMoreBtn.textContent = 'Load more';
  } catch (err) {
    if (reset) {
      els.jwGrid.innerHTML = '';
      els.jwGrid.appendChild(el('div', 'empty-state', `JustWatch error: ${err.message}`));
    }
    els.jwLoadMoreBtn.disabled = false;
    els.jwLoadMoreBtn.textContent = 'Load more';
  }
}

async function loadCinemaInitial() {
  state.jwLoaded = true;
  await Promise.all([loadJwProviders(), loadJwCatalog(true)]);
}

async function openJwDetailModal(entryId, stub = null) {
  if (!entryId) return;
  openModal(stub?.title || 'Loading...', el('div', 'empty-state', 'Loading JustWatch details...'), { cinema: true });
  try {
    const res = await apiFetch(`/api/v2/jw/details/${encodeURIComponent(entryId)}?country=${encodeURIComponent(state.jwCountry)}`);
    const d = res.data;
    const root = el('div', 'cinema-modal');

    // Full-bleed 1920px Backdrop Header
    const banner = el('div', 'cinema-modal-banner');
    const heroBg = (d.backdrops && d.backdrops[0]) || d.poster || stub?.poster;
    if (heroBg) banner.appendChild(imgWithFallback(heroBg, 'cinema-modal-bg', d.title || '', { eager: true }));
    banner.appendChild(el('div', 'cinema-modal-scrim'));

    const closeBtn = el('button', 'cinema-modal-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close preview');
    closeBtn.addEventListener('click', closeModal);
    banner.appendChild(closeBtn);

    const bBody = el('div', 'cinema-modal-banner-body');
    const lk = el('div', 'hero-k-lockup');
    lk.appendChild(el('span', 'hero-k-mark'));
    lk.appendChild(el('span', 'hero-k-text', d.type === 'SHOW' ? 'TV SERIES' : 'MOVIE'));
    lk.appendChild(el('span', 'hero-k-rank', `JustWatch · ${state.jwCountry}`));
    bBody.appendChild(lk);
    bBody.appendChild(el('h2', 'cinema-modal-title', d.title || 'Untitled'));

    const tele = el('div', 'hero-telemetry');
    [
      d.imdbScore ? `IMDb ★ ${Number(d.imdbScore).toFixed(1)}${d.imdbVotes ? ` (${formatVotes(d.imdbVotes)})` : ''}` : null,
      d.tomatometer ? `RT ${d.tomatometer}%` : null,
      d.tmdbScore ? `TMDB ${Number(d.tmdbScore).toFixed(1)}` : null,
      d.jwRating ? `JW ${d.jwRating}%` : null,
      d.releaseYear ? String(d.releaseYear) : null,
      d.certification || null,
      d.runtime ? `${d.runtime}m` : null,
    ].filter(Boolean).forEach(part => tele.appendChild(el('span', '', part)));
    bBody.appendChild(tele);

    const actions = el('div', 'cinema-modal-actions');
    const playDirectBtn = el('button', 'btn-hero-play');
    playDirectBtn.type = 'button';
    playDirectBtn.innerHTML = `${SVG_PLAY_TRI}<span>Play in KomaDeck</span>`;
    playDirectBtn.addEventListener('click', () => {
      closeModal();
      openJwWatch(d);
    });
    actions.appendChild(playDirectBtn);
    const topStream = (d.offers || []).find(o => (o.monetizationType === 'FLATRATE' || o.monetizationType === 'FREE' || o.monetizationType === 'ADS') && o.url);
    if (topStream) {
      const watchLink = el('a', 'btn-hero-info');
      watchLink.href = safeUrl(topStream.url);
      watchLink.target = '_blank';
      watchLink.rel = 'noopener noreferrer';
      watchLink.innerHTML = `${SVG_PLAY_TRI}<span>${topStream.providerName}</span>`;
      actions.appendChild(watchLink);
    }
    if ((d.genreCodes || []).includes('ani') && d.title) {
      const animeSearchBtn = el('button', 'btn-hero-info', 'Find Anime Stream in KomaDeck');
      animeSearchBtn.type = 'button';
      animeSearchBtn.addEventListener('click', () => {
        closeModal();
        els.searchInput.value = d.title;
        runSearch(d.title, 1);
      });
      actions.appendChild(animeSearchBtn);
    }
    if (d.url) {
      const jwLink = el('a', 'btn-outline', 'JustWatch Page ↗');
      jwLink.href = safeUrl(d.url);
      jwLink.target = '_blank';
      jwLink.rel = 'noopener noreferrer';
      actions.appendChild(jwLink);
    }
    bBody.appendChild(actions);
    banner.appendChild(bBody);
    root.appendChild(banner);

    // Content Body
    const content = el('div', 'cinema-modal-content');

    const metaGrid = el('div', 'cinema-modal-meta-grid');
    const synCol = el('div');
    if (d.synopsis) synCol.appendChild(el('p', 'cinema-modal-synopsis', d.synopsis));
    metaGrid.appendChild(synCol);

    const factsCol = el('div', 'cinema-modal-facts');
    if (d.imdbId) {
      const row = el('div', 'cinema-fact');
      row.append(el('span', '', 'IMDb ID'), el('strong', '', d.imdbId));
      factsCol.appendChild(row);
    }
    if (d.totalSeasons) {
      const row = el('div', 'cinema-fact');
      row.append(el('span', '', 'Seasons'), el('strong', '', `${d.totalSeasons} Season${d.totalSeasons > 1 ? 's' : ''}`));
      factsCol.appendChild(row);
    }
    if ((d.genres || []).length) {
      const row = el('div', 'cinema-fact');
      row.appendChild(el('span', '', 'Genres'));
      const gw = el('div', 'genre-selector');
      d.genres.forEach(g => gw.appendChild(el('span', 'chip', g)));
      row.appendChild(gw);
      factsCol.appendChild(row);
    }
    metaGrid.appendChild(factsCol);
    content.appendChild(metaGrid);

    const richSec = el('div', 'cinema-modal-section');
    richSec.appendChild(el('div', 'cinema-modal-section-title', 'Cast & Crew'));
    const richGrid = el('div', 'cast-grid-rich');
    richGrid.appendChild(el('div', 'empty-state', 'Loading cast & details...'));
    richSec.appendChild(richGrid);
    content.appendChild(richSec);

    void apiFetch(`/api/v2/cinema/rich-meta?type=${d.type === 'SHOW' ? 'tv' : 'movie'}&jwId=${encodeURIComponent(d.id || '')}&imdbId=${encodeURIComponent(d.imdbId || '')}&country=${encodeURIComponent(state.jwCountry)}`)
      .then(rr => {
        const rm = rr.data;
        if (!rm || !root.isConnected) return;
        if (rm.awards) {
          synCol.appendChild(el('div', 'awards-banner', `Awards: ${rm.awards}`));
        }
        if (rm.directors?.length) {
          const rDir = el('div', 'cinema-fact');
          rDir.append(el('span', '', 'Director'), el('strong', '', rm.directors.join(', ')));
          factsCol.appendChild(rDir);
        }
        if (rm.network) {
          const rNet = el('div', 'cinema-fact');
          rNet.append(el('span', '', 'Network'), el('strong', '', rm.network));
          factsCol.appendChild(rNet);
        }
        const castList = rm.cast || [];
        richGrid.innerHTML = '';
        if (!castList.length) {
          richSec.hidden = true;
          return;
        }
        castList.slice(0, 12).forEach(person => richGrid.appendChild(buildCinemaCastCard(person, false)));
      })
      .catch(() => {
        richSec.hidden = true;
      });

    // Where to Watch Offers
    const offers = d.offers || [];
    const offerSec = el('div', 'cinema-modal-section');
    offerSec.appendChild(el('div', 'cinema-modal-section-title', `Where to Watch (${state.jwCountry})`));
    if (!offers.length) {
      offerSec.appendChild(el('div', 'empty-state', `No active streaming offers listed for ${state.jwCountry}.`));
    } else {
      const groups = [
        ['Stream (Subscription)', offers.filter(o => o.monetizationType === 'FLATRATE')],
        ['Free / With Ads', offers.filter(o => o.monetizationType === 'FREE' || o.monetizationType === 'ADS')],
        ['Rent', offers.filter(o => o.monetizationType === 'RENT')],
        ['Buy', offers.filter(o => o.monetizationType === 'BUY')],
      ];
      groups.forEach(([label, list]) => {
        if (!list.length) return;
        const gBox = el('div', 'jw-offers-group');
        gBox.appendChild(el('span', 'jw-offers-label', label));
        const grid = el('div', 'jw-offer-grid');
        list.forEach(o => {
          const a = el('a', 'jw-offer-card');
          const href = safeUrl(o.url);
          if (href) { a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
          if (o.providerIcon) a.appendChild(imgWithFallback(o.providerIcon, '', o.providerName));
          const info = el('div', 'jw-offer-info');
          info.appendChild(el('div', 'jw-offer-name', o.providerName));
          const tech = [
            o.presentationType || null,
            o.price || null,
            (o.videoTech || []).includes('DOLBY_VISION') ? 'DV' : null,
            (o.audioTech || []).includes('DOLBY_ATMOS') ? 'Atmos' : null,
          ].filter(Boolean).join(' · ');
          info.appendChild(el('div', 'jw-offer-sub', tech || label));
          a.appendChild(info);
          grid.appendChild(a);
        });
        gBox.appendChild(grid);
        offerSec.appendChild(gBox);
      });
    }
    content.appendChild(offerSec);

    // Seasons & Episodes Guide (TV Shows)
    const seasons = d.seasons || [];
    if (d.type === 'SHOW' && seasons.length) {
      const seaSec = el('div', 'cinema-modal-section');
      seaSec.appendChild(el('div', 'cinema-modal-section-title', `Seasons & Episodes (${seasons.length})`));
      const tabs = el('div', 'jw-season-tabs');
      const epWrap = el('div', 'jw-ep-list');

      const loadSeasonEps = async (seasonObj, activeBtn) => {
        tabs.querySelectorAll('.btn-outline').forEach(b => b.classList.remove('is-active'));
        activeBtn.classList.add('is-active');
        epWrap.innerHTML = '';
        epWrap.appendChild(el('div', 'empty-state', `Loading ${seasonObj.title || 'episodes'}...`));
        try {
          const er = await apiFetch(`/api/v2/jw/episodes/${encodeURIComponent(seasonObj.id)}?country=${encodeURIComponent(state.jwCountry)}`);
          const eps = er.data?.episodes || [];
          epWrap.innerHTML = '';
          if (!eps.length) {
            epWrap.appendChild(el('div', 'empty-state', 'No episode details available for this season.'));
            return;
          }
          eps.forEach(ep => {
            const ec = el('div', 'jw-ep-card is-playable');
            const eh = el('div', 'jw-ep-head');
            eh.appendChild(el('div', 'jw-ep-title', `E${String(ep.episodeNumber || 0).padStart(2, '0')} · ${ep.title || 'Episode'}`));
            const rightSide = el('div', 'jw-ep-actions');
            const meta = [ep.releaseDate || ep.releaseYear, ep.runtime ? `${ep.runtime}m` : null].filter(Boolean).join(' · ');
            if (meta) rightSide.appendChild(el('span', 'section-meta', meta));
            const epPlayBtn = el('button', 'jw-ep-play-btn', '▶ Play');
            epPlayBtn.type = 'button';
            rightSide.appendChild(epPlayBtn);
            eh.appendChild(rightSide);
            ec.appendChild(eh);
            if (ep.synopsis) ec.appendChild(el('p', 'jw-ep-desc', ep.synopsis));
            const playThis = () => {
              closeModal();
              openJwWatch(d, {
                seasonNumber: seasonObj.seasonNumber || 1,
                episodeNumber: ep.episodeNumber || 1,
                seasonId: seasonObj.id,
                preloadedEpisodes: eps,
              });
            };
            ec.addEventListener('click', playThis);
            epWrap.appendChild(ec);
          });
        } catch (err) {
          epWrap.innerHTML = '';
          epWrap.appendChild(el('div', 'empty-state', err.message));
        }
      };

      seasons.forEach((s, idx) => {
        const b = el('button', `btn-outline${idx === 0 ? ' is-active' : ''}`, s.title || `Season ${s.seasonNumber || idx + 1}`);
        b.type = 'button';
        b.addEventListener('click', () => loadSeasonEps(s, b));
        tabs.appendChild(b);
      });
      seaSec.append(tabs, epWrap);
      content.appendChild(seaSec);
      const firstBtn = tabs.querySelector('button');
      if (firstBtn) loadSeasonEps(seasons[0], firstBtn);
    }

    root.appendChild(content);
    openModal(d.title || 'Details', root, { cinema: true });
  } catch (err) {
    openModal('Error', el('div', 'empty-state', err.message));
  }
}

/* ---------- Search & Browse ---------- */
function setSearchMode(mode) {
  state.searchMode = mode === 'jw' || mode === 'anime' ? mode : 'all';
  els.searchModeAll?.classList.toggle('is-active', state.searchMode === 'all');
  els.searchModeAnime?.classList.toggle('is-active', state.searchMode === 'anime');
  els.searchModeJw?.classList.toggle('is-active', state.searchMode === 'jw');
  if (els.searchModeHint) {
    els.searchModeHint.textContent =
      state.searchMode === 'jw'
        ? 'Movies & TV'
        : state.searchMode === 'anime'
          ? 'Anime catalog'
          : 'Anime, Movies & TV combined';
  }
  els.searchInput.placeholder =
    state.searchMode === 'jw'
      ? 'Search movies & TV shows...'
      : state.searchMode === 'anime'
        ? 'Search anime...'
        : 'Search anime, movies & TV shows...';
  if (els.searchQuickGenres) els.searchQuickGenres.hidden = state.searchMode === 'jw';
  els.suggestionsPanel.hidden = true;
}

function appendSuggestionRow(rowData) {
  const isJw = rowData.kind === 'jw';
  const item = rowData.item;
  const row = el('button', 'suggestion-item');
  row.type = 'button';
  row.appendChild(imgWithFallback(item.poster, '', ''));
  const mw = el('div');
  mw.style.minWidth = '0';
  mw.appendChild(el('div', 'suggestion-title', item.title || 'Untitled'));
  mw.appendChild(el('div', 'suggestion-meta', isJw
    ? [item.type === 'SHOW' ? 'TV Show' : 'Movie', item.releaseYear, item.imdbScore ? `IMDb ★ ${Number(item.imdbScore).toFixed(1)}` : null].filter(Boolean).join(' · ')
    : ['Anime', item.type, item.aired].filter(Boolean).join(' · ')));
  row.appendChild(mw);
  row.addEventListener('click', () => {
    closeSearchOverlay();
    if (!item.id) return;
    if (isJw) openJwWatchById(item.id, { stub: item });
    else openAnime(item.id);
  });
  els.suggestionsPanel.appendChild(row);
}

let suggestTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  const kw = els.searchInput.value.trim();
  if (kw.length < 2) { els.suggestionsPanel.hidden = true; return; }
  suggestTimer = setTimeout(async () => {
    try {
      const mode = state.searchMode;
      const [animeSettled, jwSettled] = await Promise.allSettled([
        mode !== 'jw' ? apiFetch(`/api/v2/suggestion?keyword=${encodeURIComponent(kw)}`) : Promise.resolve(null),
        mode !== 'anime' ? apiFetch(`/api/v2/jw/search?q=${encodeURIComponent(kw)}&country=${encodeURIComponent(state.jwCountry)}&count=${mode === 'jw' ? 7 : 4}`) : Promise.resolve(null),
      ]);
      const animeItems = animeSettled.status === 'fulfilled' && Array.isArray(animeSettled.value?.data)
        ? animeSettled.value.data.map(item => ({ kind: 'anime', item }))
        : [];
      const jwItems = jwSettled.status === 'fulfilled' && Array.isArray(jwSettled.value?.data?.items)
        ? jwSettled.value.data.items.map(item => ({ kind: 'jw', item }))
        : [];
      const combined = [];
      const maxLen = Math.max(animeItems.length, jwItems.length);
      for (let i = 0; i < maxLen; i++) {
        if (jwItems[i]) combined.push(jwItems[i]);
        if (animeItems[i]) combined.push(animeItems[i]);
      }
      els.suggestionsPanel.innerHTML = '';
      if (!combined.length) { els.suggestionsPanel.hidden = true; return; }
      combined.slice(0, 8).forEach(appendSuggestionRow);
      els.suggestionsPanel.hidden = false;
    } catch {
      els.suggestionsPanel.hidden = true;
    }
  }, 220);
});

document.addEventListener('click', e => {
  if (!els.searchForm.contains(e.target)) els.suggestionsPanel.hidden = true;
});

els.searchForm.addEventListener('submit', async e => {
  e.preventDefault();
  const kw = els.searchInput.value.trim();
  if (!kw) return;
  closeSearchOverlay();
  if (state.searchMode === 'jw') {
    state.jwQuery = kw;
    if (els.jwSearchInput) els.jwSearchInput.value = kw;
    switchView('cinema');
    if (!state.jwProviders.length) await loadJwProviders();
    await loadJwCatalog(true);
    return;
  }
  await runSearch(kw, 1);
});

async function runSearch(keyword, page, opts = {}) {
  const seq = ++state.searchSeq;
  state.lastSearchQuery = keyword;
  switchView('discover', { skipHistory: true });
  els.searchResultsSection.hidden = false;
  els.searchResultsTitle.textContent = `Results for "${keyword}"`;
  els.searchResultsMeta.textContent = 'Searching Anime & Movies/TV...';
  els.searchResultsGrid.innerHTML = '';
  if (!opts.skipHistory) recordRoute(opts.replaceHistory ? 'replace' : 'push', 'Search');
  requestAnimationFrame(() => {
    els.searchResultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  try {
    const mode = state.searchMode;
    const [animeRes, jwRes] = await Promise.allSettled([
      apiFetch(`/api/v2/search?keyword=${encodeURIComponent(keyword)}&page=${page}`),
      mode === 'all' && page === 1
        ? apiFetch(`/api/v2/jw/search?q=${encodeURIComponent(keyword)}&country=${encodeURIComponent(state.jwCountry)}&count=12`)
        : Promise.resolve(null),
    ]);
    if (seq !== state.searchSeq) return;
    const animeItems = animeRes.status === 'fulfilled' ? (animeRes.value?.data?.response || []) : [];
    const info = animeRes.status === 'fulfilled' ? (animeRes.value?.data?.pageInfo || {}) : {};
    const jwItems = jwRes.status === 'fulfilled' ? (jwRes.value?.data?.items || []) : [];

    const totalCount = animeItems.length + jwItems.length;
    els.searchResultsMeta.textContent = jwItems.length
      ? `${jwItems.length} Movies & TV · Page ${info.currentPage || page} / ${info.totalPages || 1}`
      : `Page ${info.currentPage || page} / ${info.totalPages || 1}`;

    if (!totalCount) {
      els.searchResultsGrid.appendChild(el('div', 'empty-state', 'No matches found.'));
      els.searchPagination.innerHTML = '';
      return;
    }

    const frag = document.createDocumentFragment();
    const maxLen = Math.max(animeItems.length, jwItems.length);
    for (let i = 0; i < maxLen; i++) {
      if (jwItems[i]) frag.appendChild(buildJwCard(jwItems[i]));
      if (animeItems[i]) frag.appendChild(buildAnimeCard(animeItems[i]));
    }
    els.searchResultsGrid.appendChild(frag);
    renderPagination(els.searchPagination, info.currentPage || page, info.totalPages || 1, info.hasNextPage, p => runSearch(keyword, p));
  } catch (err) {
    els.searchResultsMeta.textContent = err.message;
  }
}

els.clearSearchBtn.addEventListener('click', () => {
  els.searchInput.value = '';
  state.lastSearchQuery = '';
  els.searchResultsSection.hidden = true;
  if (state.view === 'discover') recordRoute('replace');
});

function renderPagination(container, page, total, hasNext, onPage) {
  container.innerHTML = '';
  if (total <= 1) return;
  const prev = el('button', 'btn-outline', 'Prev');
  prev.type = 'button';
  prev.disabled = page <= 1;
  prev.addEventListener('click', () => onPage(page - 1));
  const next = el('button', 'btn-outline', 'Next');
  next.type = 'button';
  next.disabled = !hasNext && page >= total;
  next.addEventListener('click', () => onPage(page + 1));
  container.append(prev, el('span', '', `${page} / ${total}`), next);
}

async function loadGenresAndFilter() {
  try {
    const res = await apiFetch('/api/v2/genres');
    state.genres = Array.isArray(res.data) ? res.data : [];
    renderGenreChips();
    await runFilter(1);
  } catch (err) {
    els.browseMeta.textContent = err.message;
  }
}

function renderGenreChips() {
  els.filterGenres.innerHTML = '';
  state.genres.forEach(g => {
    const btn = el('button', `genre-chip${state.filterGenres.has(g) ? ' is-selected' : ''}`, g);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      if (state.filterGenres.has(g)) state.filterGenres.delete(g);
      else state.filterGenres.add(g);
      renderGenreChips();
    });
    els.filterGenres.appendChild(btn);
  });
}

async function runFilter(page = 1) {
  const seq = ++state.filterSeq;
  const params = new URLSearchParams({
    type: els.filterType.value,
    status: els.filterStatus.value,
    language: els.filterLanguage.value,
    sort: els.filterSort.value,
    page: String(page),
  });
  if (state.filterGenres.size > 0) params.set('genres', [...state.filterGenres].join(','));
  els.browseMeta.textContent = 'Loading...';
  els.browseGrid.innerHTML = '';
  try {
    const res = await apiFetch(`/api/v2/filter?${params.toString()}`);
    if (seq !== state.filterSeq) return;
    const items = res.data?.response || [];
    const info = res.data?.pageInfo || {};
    els.browseMeta.textContent = `Page ${info.currentPage || page} / ${info.totalPages || 1}`;
    if (!items.length) {
      els.browseGrid.appendChild(el('div', 'empty-state', 'No matching shows.'));
      els.browsePagination.innerHTML = '';
      return;
    }
    renderGrid(els.browseGrid, items);
    renderPagination(els.browsePagination, info.currentPage || page, info.totalPages || 1, info.hasNextPage, p => runFilter(p));
  } catch (err) {
    els.browseMeta.textContent = err.message;
  }
}

/* ---------- Watch View & Better Episode Switcher ---------- */
function destroyActivePlayer() {
  clearTimeout(seekHudTimer);
  if (document.pictureInPictureElement) {
    try { document.exitPictureInPicture().catch(() => {}); } catch { /* ignore */ }
  }
  if (state.playerInstance) {
    try { state.playerInstance.destroy(); } catch { /* ignore */ }
    state.playerInstance = null;
  }
  if (state.hls) {
    try { state.hls.destroy(); } catch { /* ignore */ }
    state.hls = null;
  }
  els.playerFrameWrap.querySelectorAll('video, audio').forEach(m => {
    try {
      m.pause();
      m.autoplay = false;
      m.removeAttribute('src');
      m.innerHTML = '';
      m.load();
    } catch { /* ignore */ }
  });
  els.playerFrameWrap.querySelectorAll('iframe').forEach(f => {
    try { f.src = 'about:blank'; } catch { /* ignore */ }
  });
  state.extracted = null;
  els.playerFrameWrap.classList.remove('is-idle', 'has-open-menu');
  els.playerFrameWrap.innerHTML = '';
}

function prefetchQuiet(url) {
  if (!url || prefetchedUrls.has(url)) return;
  prefetchedUrls.add(url);
  fetch(url, { priority: 'low' }).catch(() => prefetchedUrls.delete(url));
}

function buildPlayUrl(epId, type, warm = true, resumeSec = 0) {
  const q = encodeURIComponent(getSettings().defaultQuality || '720');
  const t = Math.max(0, Math.floor(Number(resumeSec) || 0));
  return `/api/v2/play/${encodeURIComponent(epId)}?type=${encodeURIComponent(type)}&q=${q}&t=${t}&warm=${warm ? 1 : 0}`;
}

function prefetchEpisodePlay(epId, type, warm = false, resumeSec = 0) {
  if (!epId) return;
  const playUrl = buildPlayUrl(epId, type, warm, resumeSec);
  apiFetch(playUrl, { priority: 'low', silent: true }).catch(() => {});
}

function prefetchAnimeShow(animeId, extraEp = null) {
  if (!animeId) return;
  if (String(animeId).startsWith('jw:')) {
    const jwId = String(animeId).slice(3);
    apiFetch(`/api/v2/jw/details/${encodeURIComponent(jwId)}?country=${encodeURIComponent(state.jwCountry)}`, {
      priority: 'low',
      silent: true,
    }).catch(() => {});
    return;
  }
  apiFetch(`/api/v2/anime/${encodeURIComponent(animeId)}`, { priority: 'low', silent: true }).catch(() => {});
  apiFetch(`/api/v2/episodes/${encodeURIComponent(animeId)}`, { priority: 'low', silent: true }).catch(() => {});
  if (extraEp?.episodeId) {
    prefetchEpisodePlay(extraEp.episodeId, extraEp.audioType || getSettings().defaultAudio || 'sub', true, extraEp.resumeTime || 0);
  }
}

function showSeekHud(text, sticky = false) {
  let hud = els.playerFrameWrap.querySelector('.seek-hud');
  if (!hud) {
    hud = el('div', 'seek-hud');
    els.playerFrameWrap.appendChild(hud);
  }
  hud.textContent = text;
  hud.hidden = false;
  clearTimeout(seekHudTimer);
  if (!sticky) seekHudTimer = setTimeout(() => { hud.hidden = true; }, 800);
}

function hideSeekHud() {
  const hud = els.playerFrameWrap.querySelector('.seek-hud');
  if (hud && hud.textContent === 'Buffering…') hud.hidden = true;
}

async function openAnime(id, opts = {}) {
  if (!id) return;
  if (String(id).startsWith('jw:')) {
    return openJwWatchById(String(id).slice(3), opts);
  }
  const watchToken = ++state.watchSeq;
  const segBar = els.audioSubBtn?.closest('.segmented');
  if (segBar) segBar.hidden = false;
  els.downloadEpBtn.hidden = false;
  showAlert('');
  switchView('watch', { skipHistory: opts.skipHistory });
  destroyActivePlayer();
  clearInterval(state.nextAirInterval);
  els.watchHeaderTitle.textContent = 'Loading...';
  els.watchSeasonPill.hidden = true;
  els.watchHeaderAlt.hidden = true;
  els.watchHeaderEp.textContent = '';
  els.watchSeasonSelectWrap.hidden = true;
  els.watchSeasonsBar.hidden = true;
  els.watchSeasonsStrip.innerHTML = '';
  els.playerFrameWrap.appendChild(el('div', 'player-placeholder', 'Loading video...'));
  els.episodeList.innerHTML = '';
  els.episodeList.appendChild(el('div', 'empty-state', 'Loading episodes...'));
  els.epRangeBar.hidden = true;
  els.serverSelect.innerHTML = '';
  els.downloadEpBtn.disabled = true;
  els.detailSheet.hidden = true;
  els.nextAirBlock.hidden = true;
  els.seasonsBlock.hidden = true;
  els.charactersBlock.hidden = true;
  els.relatedBlock.hidden = true;
  els.recommendedBlock.hidden = true;

  state.audioType = opts.audioType || getSettings().defaultAudio || 'sub';
  state.resumeTime = typeof opts.resumeTime === 'number' ? opts.resumeTime : null;

  try {
    const [detailRes, epsRes] = await Promise.all([
      apiFetch(`/api/v2/anime/${encodeURIComponent(id)}`),
      apiFetch(`/api/v2/episodes/${encodeURIComponent(id)}`),
    ]);
    if (state.view !== 'watch' || state.watchSeq !== watchToken) return;
    state.currentAnime = detailRes.data;
    recordTitleMeta(id, {
      title: detailRes.data?.title,
      genres: detailRes.data?.genres,
      type: detailRes.data?.type,
      year: String(detailRes.data?.aired?.from || '').match(/\b(19|20)\d{2}\b/)?.[0],
      score: detailRes.data?.MAL_score,
      kind: 'anime',
    });
    state.episodes = Array.isArray(epsRes.data) ? epsRes.data : [];
    const curTitle = state.currentAnime.title || id;
    els.watchHeaderTitle.textContent = curTitle;
    const seasonTag = extractSeasonTag(curTitle, state.currentAnime.type);
    els.watchSeasonPill.hidden = !seasonTag;
    els.watchSeasonPill.textContent = seasonTag;
    const altTitle = state.currentAnime.japanese || state.currentAnime.alternativeTitle || '';
    els.watchHeaderAlt.hidden = !altTitle || altTitle === curTitle;
    els.watchHeaderAlt.textContent = altTitle;
    syncFavoriteButtons();
    renderDetailSheet();
    loadNextAir(id);
    loadCharacters(id, 1);

    const p = activeProfile();
    const serverSaved = p?.progress?.[id];
    const localSaved = p ? getLocalProgress(p.id, id) : null;
    const saved =
      localSaved && (!serverSaved || (localSaved.updatedAt || 0) >= (serverSaved.updatedAt || 0))
        ? localSaved
        : serverSaved;

    let targetEp = null;
    if (opts.episodeId) targetEp = state.episodes.find(e => e.id === opts.episodeId) || null;
    else if (saved?.episodeId) {
      targetEp = state.episodes.find(e => e.id === saved.episodeId) || null;
    }
    if (!targetEp && state.episodes.length > 0) targetEp = state.episodes[0];
    if (targetEp && state.resumeTime === null && saved?.currentTime && String(saved.episodeId) === String(targetEp.id)) {
      state.resumeTime = saved.currentTime;
    }

    if (targetEp) {
      const idx = state.episodes.indexOf(targetEp);
      state.epChunkIndex = Math.floor(Math.max(0, idx) / EP_CHUNK);
      renderEpisodes();
      await selectEpisode(targetEp, { keepResume: true, skipRoutePush: opts.skipHistory });
    } else {
      renderEpisodes();
      destroyActivePlayer();
      els.playerFrameWrap.appendChild(el('div', 'player-placeholder', 'No episodes available.'));
      if (!opts.skipHistory) recordRoute(state.routeStack[state.routeStack.length - 1]?.view === 'watch' ? 'replace' : 'push');
    }
  } catch (err) {
    showAlert(`Failed to load show: ${err.message}`);
  }
}

function renderEpisodes() {
  const total = state.episodes.length;
  els.episodeHeading.textContent = `Episodes (${total})`;
  els.epViewGridBtn.classList.toggle('is-active', state.epViewMode === 'grid');
  els.epViewListBtn.classList.toggle('is-active', state.epViewMode === 'list');
  els.episodeList.className = `episode-list ${state.epViewMode === 'grid' ? 'is-grid' : 'is-list'}`;

  const q = els.epJumpInput.value.trim().toLowerCase();
  const watched = state.currentAnime?.id ? watchedEpisodeSet(state.currentAnime.id) : new Set();

  // Range tabs when > EP_CHUNK episodes and not searching
  if (!q && total > EP_CHUNK) {
    const numChunks = Math.ceil(total / EP_CHUNK);
    state.epChunkIndex = Math.min(state.epChunkIndex, numChunks - 1);
    els.epRangeBar.hidden = false;
    els.epRangeBar.innerHTML = '';
    for (let i = 0; i < numChunks; i++) {
      const startNum = state.episodes[i * EP_CHUNK]?.episodeNumber || i * EP_CHUNK + 1;
      const endIdx = Math.min(total - 1, (i + 1) * EP_CHUNK - 1);
      const endNum = state.episodes[endIdx]?.episodeNumber || endIdx + 1;
      const btn = el('button', `ep-range-btn${i === state.epChunkIndex ? ' is-active' : ''}`, `${startNum}–${endNum}`);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.epChunkIndex = i;
        renderEpisodes();
      });
      els.epRangeBar.appendChild(btn);
    }
  } else {
    els.epRangeBar.hidden = true;
  }

  let visible = state.episodes;
  if (q) {
    visible = state.episodes.filter(
      ep =>
        String(ep.episodeNumber).includes(q) ||
        (ep.title || '').toLowerCase().includes(q) ||
        (ep.alternativeTitle || '').toLowerCase().includes(q)
    );
  } else if (total > EP_CHUNK) {
    const start = state.epChunkIndex * EP_CHUNK;
    visible = state.episodes.slice(start, start + EP_CHUNK);
  }

  els.episodeList.innerHTML = '';
  if (!visible.length) {
    els.episodeList.appendChild(el('div', 'empty-state', 'No matching episodes.'));
    return;
  }

  visible.forEach(ep => {
    const isActive = state.currentEpisode?.id === ep.id;
    const isWatched = watched.has(ep.id);
    let hoverTimer = null;
    const isCinemaItem = Boolean(state.currentAnime?.jwData);
    const bindHover = btn => {
      if (isCinemaItem) return;
      btn.addEventListener('mouseenter', () => {
        hoverTimer = setTimeout(() => prefetchEpisodePlay(ep.id, state.audioType, false), 150);
      });
      btn.addEventListener('mouseleave', () => clearTimeout(hoverTimer));
      btn.addEventListener('pointerdown', () => {
        clearTimeout(hoverTimer);
        prefetchEpisodePlay(ep.id, state.audioType, true);
      }, { passive: true });
    };
    const activateEp = () => (isCinemaItem ? selectCinemaEpisode(ep) : selectEpisode(ep));
    if (state.epViewMode === 'grid') {
      const btn = el('button', `ep-tile${isActive ? ' is-active' : ''}${ep.isFiller ? ' is-filler' : ''}${isWatched ? ' is-watched' : ''}`, String(ep.episodeNumber));
      btn.type = 'button';
      btn.title = ep.title || `Episode ${ep.episodeNumber}`;
      bindHover(btn);
      btn.addEventListener('click', activateEp);
      els.episodeList.appendChild(btn);
    } else {
      const btn = el('button', `episode-item${isActive ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.appendChild(el('span', 'ep-num', String(ep.episodeNumber).padStart(2, '0')));
      btn.appendChild(el('span', 'ep-title', ep.title || `Episode ${ep.episodeNumber}`));
      const badge = el('span', 'ep-flag', isWatched ? 'Seen' : ep.isFiller ? 'Filler' : '');
      if (!badge.textContent) badge.style.display = 'none';
      btn.appendChild(badge);
      bindHover(btn);
      btn.addEventListener('click', activateEp);
      els.episodeList.appendChild(btn);
    }
  });
}

async function selectEpisode(ep, opts = {}) {
  state.currentEpisode = ep;
  if (!opts.keepResume) state.resumeTime = null;
  const idx = state.episodes.indexOf(ep);
  if (idx >= 0) state.epChunkIndex = Math.floor(idx / EP_CHUNK);
  els.watchHeaderEp.textContent = `EP ${ep.episodeNumber}${ep.title ? ` — ${ep.title}` : ''}`;
  els.prevEpBtn.disabled = idx <= 0;
  els.nextEpBtn.disabled = idx < 0 || idx >= state.episodes.length - 1;
  renderEpisodes();
  if (!opts.skipRoutePush) {
    const isNewWatchEntry = state.routeStack[state.routeStack.length - 1]?.view !== 'watch';
    recordRoute(isNewWatchEntry ? 'push' : 'replace');
  } else {
    recordRoute('replace');
  }
  await loadServers(ep.id, state.audioType);
}

async function loadServers(episodeId, type) {
  const watchToken = state.watchSeq;
  state.servers = [];
  state.currentServer = null;
  els.downloadEpBtn.disabled = true;
  els.serverSelect.innerHTML = '<option>Loading...</option>';
  els.audioSubBtn.classList.toggle('is-active', type === 'sub');
  els.audioDubBtn.classList.toggle('is-active', type === 'dub');

  try {
    const resumeHint = state.resumeTime && state.resumeTime > 2 ? state.resumeTime : 0;
    const json = await apiFetch(buildPlayUrl(episodeId, type, true, resumeHint));
    if (state.view !== 'watch' || state.watchSeq !== watchToken) return;
    const servers = json.data?.servers || [];
    state.servers = servers;
    els.serverSelect.innerHTML = '';
    if (!servers.length) {
      els.serverSelect.innerHTML = '<option>None</option>';
      destroyActivePlayer();
      els.playerFrameWrap.appendChild(el('div', 'player-placeholder', `No ${type.toUpperCase()} stream for this episode.`));
      return;
    }

    servers.forEach((srv, idx) => {
      const label = isDirectExtractable(srv) ? `${srv.serverName || 's-3'} (Fast)` : `${srv.serverName || `s-${idx + 1}`} (Embed)`;
      const opt = el('option', '', label);
      opt.value = String(idx);
      els.serverSelect.appendChild(opt);
    });
    const preExtracted = json.data?.extracted || null;
    await mountServer(servers[0], preExtracted);
  } catch (err) {
    destroyActivePlayer();
    els.playerFrameWrap.appendChild(el('div', 'player-placeholder', err.message));
  }
}

async function mountServer(server, preExtracted = null) {
  state.currentServer = server;
  els.downloadEpBtn.disabled = !isDirectExtractable(server);
  if (isDirectExtractable(server)) await mountDirectHls(server, preExtracted);
  else mountIframe(server);
}

async function mountDirectHls(server, preExtracted = null) {
  const watchToken = state.watchSeq;
  state.currentMode = 'hls';
  destroyActivePlayer();
  if (!preExtracted) {
    els.playerFrameWrap.appendChild(el('div', 'player-placeholder', 'Loading video...'));
  }
  const s = getSettings();

  try {
    let extracted = preExtracted;
    if (!extracted) {
      const q = encodeURIComponent(s.defaultQuality || '720');
      const t = Math.max(0, Math.floor(state.resumeTime || 0));
      const json = await apiFetch(`/api/v2/extract?url=${encodeURIComponent(server.iframe)}&q=${q}&t=${t}&warm=1`);
      extracted = json.data;
    }
    if (state.view !== 'watch' || state.watchSeq !== watchToken || state.currentServer !== server) return;

    destroyActivePlayer();
    state.extracted = extracted;

    const resumeAt = state.resumeTime && state.resumeTime > 2 ? state.resumeTime : 0;
    state.resumeTime = null;

    const player = mountCustomPlayer({
      container: els.playerFrameWrap,
      extracted,
      audioType: state.audioType,
      servers: state.servers,
      currentServer: server,
      settings: s,
      resumeTime: resumeAt,
      onPersistSetting: patch => persistSettingsPatch(patch),
      onSwitchAudioType: async (nextType, curTime) => {
        state.audioType = nextType;
        state.resumeTime = curTime;
        if (state.currentEpisode) await loadServers(state.currentEpisode.id, nextType);
      },
      onSwitchServer: async (srv, curTime) => {
        state.resumeTime = curTime;
        await mountServer(srv);
      },
      onProgress: (video, force) => reportProgress(video, force),
      onEnded: () => {
        if (getSettings().autoPlayNext) advanceEpisode(1);
      },
      onShowHud: (txt, sticky) => showSeekHud(txt, sticky),
      onHideHud: () => hideSeekHud(),
      onPrefetchNext: () => {
        const idx = state.episodes.indexOf(state.currentEpisode);
        if (idx >= 0 && state.episodes[idx + 1]) {
          prefetchEpisodePlay(state.episodes[idx + 1].id, state.audioType, true, 0);
        }
        if (state.currentEpisode?.id) {
          const altAudio = state.audioType === 'sub' ? 'dub' : 'sub';
          prefetchEpisodePlay(state.currentEpisode.id, altAudio, false, 0);
        }
      },
      onPrefetchIntro: url => prefetchQuiet(url),
    });

    state.playerInstance = player;
    state.hls = player.hls;

    // Keep outside controls synced cleanly too
    els.captionSelect.hidden = true;
    els.qualitySelect.hidden = true;
    els.serverSelect.hidden = true;
  } catch (err) {
    if (state.currentServer !== server) return;
    destroyActivePlayer();
    const wrap = el('div', 'player-placeholder');
    wrap.appendChild(el('div', '', `Stream failed: ${err.message}`));
    const fb = el('button', 'btn-outline', 'Try backup embed');
    fb.type = 'button';
    fb.style.marginTop = '12px';
    fb.addEventListener('click', () => mountIframe(server));
    wrap.appendChild(fb);
    els.playerFrameWrap.appendChild(wrap);
  }
}

/* ---------- Cinema Movie & TV In-App Playback ---------- */
async function openJwWatchById(entryId, opts = {}) {
  if (!entryId) return;
  try {
    const res = await apiFetch(`/api/v2/jw/details/${encodeURIComponent(entryId)}?country=${encodeURIComponent(state.jwCountry)}`);
    if (res.data) await openJwWatch(res.data, opts);
  } catch (err) {
    if (opts.stub?.tmdbId) await openJwWatch(opts.stub, opts);
    else toast(err.message || 'Could not load title details');
  }
}

function buildCinemaEpisodeList(d, seasonNumber, rawEpisodes = []) {
  if (d.type !== 'SHOW') {
    return [{
      id: `jw:${d.id}:movie`,
      episodeNumber: 1,
      seasonNumber: 1,
      title: d.title || 'Feature Film',
    }];
  }
  return (rawEpisodes || []).map(ep => ({
    id: `jw:${d.id}:s${seasonNumber}:e${ep.episodeNumber || 1}`,
    episodeNumber: ep.episodeNumber || 1,
    seasonNumber,
    title: ep.title || `Episode ${ep.episodeNumber || 1}`,
    synopsis: ep.synopsis || null,
    runtime: ep.runtime || null,
  }));
}

function renderCinemaSeasonsUi(d, activeSeasonNum) {
  const seasons = d.seasons || [];
  const hasMultiple = d.type === 'SHOW' && seasons.length > 1;
  els.watchSeasonSelectWrap.hidden = !hasMultiple;
  els.watchSeasonsBar.hidden = !hasMultiple;
  if (!hasMultiple) return;

  els.watchSeasonsLabel.textContent = `Seasons (${seasons.length})`;
  const curSeason = seasons.find(s => Number(s.seasonNumber) === Number(activeSeasonNum)) || seasons[0];
  els.watchSeasonsCurrent.textContent = curSeason?.title || `Season ${activeSeasonNum}`;

  els.watchSeasonSelect.innerHTML = '';
  seasons.forEach(s => {
    const opt = el('option', '', s.title || `Season ${s.seasonNumber}`);
    opt.value = String(s.seasonNumber);
    if (Number(s.seasonNumber) === Number(activeSeasonNum)) opt.selected = true;
    els.watchSeasonSelect.appendChild(opt);
  });

  els.watchSeasonsStrip.innerHTML = '';
  seasons.forEach(s => {
    const isAct = Number(s.seasonNumber) === Number(activeSeasonNum);
    const card = el('button', `watch-season-card${isAct ? ' is-active' : ''}`);
    card.type = 'button';
    card.appendChild(imgWithFallback(s.poster || d.poster, 'watch-season-poster', s.title || ''));
    const meta = el('div', 'watch-season-meta');
    if (isAct) meta.appendChild(el('span', 'watch-season-badge', 'Watching'));
    meta.appendChild(el('span', 'watch-season-name', s.title || `Season ${s.seasonNumber}`));
    card.appendChild(meta);
    card.addEventListener('click', () => {
      if (!isAct) loadJwWatchSeason(d, s);
    });
    els.watchSeasonsStrip.appendChild(card);
  });
}

async function loadJwWatchSeason(d, seasonObj, targetEpNum = 1, keepResume = false, skipRoutePush = false) {
  const watchToken = state.watchSeq;
  const sNum = Number(seasonObj?.seasonNumber) || 1;
  state.currentJwSeason = sNum;
  renderCinemaSeasonsUi(d, sNum);
  els.episodeList.innerHTML = '';
  els.episodeList.appendChild(el('div', 'empty-state', `Loading Season ${sNum}...`));
  try {
    const er = await apiFetch(`/api/v2/jw/episodes/${encodeURIComponent(seasonObj.id)}?country=${encodeURIComponent(state.jwCountry)}`);
    if (state.view !== 'watch' || state.watchSeq !== watchToken) return;
    const eps = er.data?.episodes || [];
    state.episodes = buildCinemaEpisodeList(d, sNum, eps.length ? eps : [{ episodeNumber: 1, title: 'Episode 1' }]);
    const chosen = state.episodes.find(x => x.episodeNumber === Number(targetEpNum)) || state.episodes[0];
    state.epChunkIndex = Math.floor(Math.max(0, state.episodes.indexOf(chosen)) / EP_CHUNK);
    renderCinemaEpisodes();
    if (chosen) await selectCinemaEpisode(chosen, { keepResume, skipRoutePush });
  } catch (err) {
    if (state.view === 'watch' && state.watchSeq === watchToken) {
      toast(err.message || 'Could not load season episodes');
    }
  }
}

function renderCinemaEpisodes() {
  renderEpisodes();
}

async function openJwWatch(d, opts = {}) {
  if (!d?.id) return;
  const watchToken = ++state.watchSeq;
  showAlert('');
  switchView('watch', { skipHistory: opts.skipHistory });
  destroyActivePlayer();
  clearInterval(state.nextAirInterval);

  if (!d.tmdbId) {
    try {
      const fresh = await apiFetch(`/api/v2/jw/details/${encodeURIComponent(d.id)}?country=${encodeURIComponent(state.jwCountry)}`);
      if (state.view !== 'watch' || state.watchSeq !== watchToken) return;
      if (fresh.data) d = fresh.data;
    } catch { /* fall through */ }
  }
  if (state.view !== 'watch' || state.watchSeq !== watchToken) return;

  const segBar = els.audioSubBtn?.closest('.segmented');
  if (segBar) segBar.hidden = true;
  els.downloadEpBtn.hidden = true;
  els.serverSelect.innerHTML = '';
  els.nextAirBlock.hidden = true;
  els.seasonsBlock.hidden = true;
  els.charactersBlock.hidden = true;
  els.relatedBlock.hidden = true;
  els.recommendedBlock.hidden = true;

  const animeId = `jw:${d.id}`;
  state.currentAnime = {
    id: animeId,
    title: d.title || d.id,
    poster: d.poster || null,
    type: d.type === 'SHOW' ? 'TV Series' : 'Feature Film',
    genres: d.genres || [],
    synopsis: d.synopsis || '',
    aired: d.releaseYear ? { from: String(d.releaseYear) } : null,
    duration: d.runtime ? `${d.runtime} min` : null,
    rating: d.certification || null,
    MAL_score: d.imdbScore ? String(Number(d.imdbScore).toFixed(1)) : null,
    jwData: d,
  };

  els.watchHeaderTitle.textContent = state.currentAnime.title;
  recordTitleMeta(animeId, {
    title: d.title,
    genres: d.genres,
    type: d.type === 'SHOW' ? 'TV Series' : 'Movie',
    year: d.releaseYear,
    score: d.imdbScore || d.tmdbScore,
    kind: 'jw',
  });
  els.watchSeasonPill.hidden = !d.releaseYear;
  els.watchSeasonPill.textContent = d.releaseYear ? String(d.releaseYear) : '';
  els.watchHeaderAlt.hidden = !d.imdbScore;
  els.watchHeaderAlt.textContent = d.imdbScore ? `IMDb ★ ${Number(d.imdbScore).toFixed(1)}` : '';
  syncFavoriteButtons();
  state.currentRichMeta = null;
  state.castFilter = 'all';
  state.castExpanded = false;
  renderDetailSheet();
  void loadCinemaRichMeta(d);
  renderSimilarCinema(d);

  const p = activeProfile();
  const serverSaved = p?.progress?.[animeId];
  const localSaved = p ? getLocalProgress(p.id, animeId) : null;
  const saved = localSaved && (!serverSaved || (localSaved.updatedAt || 0) >= (serverSaved.updatedAt || 0)) ? localSaved : serverSaved;

  state.resumeTime = typeof opts.resumeTime === 'number' ? opts.resumeTime : null;
  const epMatch = String(opts.episodeId || saved?.episodeId || '').match(/:s(\d+):e(\d+)$/i);
  const targetSeasonNum = Number(opts.seasonNumber) || (epMatch ? Number(epMatch[1]) : 1);
  const targetEpNum = Number(opts.episodeNumber) || (epMatch ? Number(epMatch[2]) : 1);
  if (state.resumeTime === null && saved?.currentTime && (!opts.episodeId || opts.episodeId === saved.episodeId)) {
    state.resumeTime = saved.currentTime;
  }

  if (d.type === 'SHOW') {
    const seasons = d.seasons || [];
    const targetSeason = seasons.find(s => Number(s.seasonNumber) === targetSeasonNum) || seasons[0];
    if (opts.preloadedEpisodes?.length) {
      state.currentJwSeason = targetSeasonNum;
      renderCinemaSeasonsUi(d, targetSeasonNum);
      state.episodes = buildCinemaEpisodeList(d, targetSeasonNum, opts.preloadedEpisodes);
      const chosen = state.episodes.find(x => x.episodeNumber === targetEpNum) || state.episodes[0];
      state.epChunkIndex = Math.floor(Math.max(0, state.episodes.indexOf(chosen)) / EP_CHUNK);
      renderCinemaEpisodes();
      if (chosen) await selectCinemaEpisode(chosen, { keepResume: true, skipRoutePush: opts.skipHistory });
      return;
    }
    if (targetSeason?.id) {
      await loadJwWatchSeason(d, targetSeason, targetEpNum, true, opts.skipHistory);
      return;
    }
    state.episodes = buildCinemaEpisodeList(d, 1, [{ episodeNumber: 1, title: 'Episode 1' }]);
  } else {
    renderCinemaSeasonsUi(d, 1);
    state.episodes = buildCinemaEpisodeList(d, 1);
  }

  const chosen = state.episodes.find(x => x.episodeNumber === targetEpNum) || state.episodes[0];
  renderCinemaEpisodes();
  if (chosen) await selectCinemaEpisode(chosen, { keepResume: true, skipRoutePush: opts.skipHistory });
}

async function selectCinemaEpisode(ep, opts = {}) {
  state.currentEpisode = ep;
  if (!opts.keepResume) state.resumeTime = null;
  const idx = state.episodes.indexOf(ep);
  if (idx >= 0) state.epChunkIndex = Math.floor(idx / EP_CHUNK);
  const d = state.currentAnime?.jwData;
  els.watchHeaderEp.textContent = d?.type === 'SHOW'
    ? `S${ep.seasonNumber || 1} E${ep.episodeNumber}${ep.title ? ` — ${ep.title}` : ''}`
    : 'Feature Film';
  els.prevEpBtn.disabled = idx <= 0;
  els.nextEpBtn.disabled = idx < 0 || idx >= state.episodes.length - 1;
  renderCinemaEpisodes();
  if (!opts.skipRoutePush) {
    const isNewWatchEntry = state.routeStack[state.routeStack.length - 1]?.view !== 'watch';
    recordRoute(isNewWatchEntry ? 'push' : 'replace');
  } else {
    recordRoute('replace');
  }
  await mountCinemaServer({ mode: 'cinema', serverName: 'VixSrc Primary', cdnFlag: '' });
}

async function mountCinemaServer(server) {
  const watchToken = state.watchSeq;
  const d = state.currentAnime?.jwData;
  const ep = state.currentEpisode;
  if (!d) return;

  state.currentMode = 'hls';
  state.currentServer = server;
  destroyActivePlayer();
  els.playerFrameWrap.appendChild(el('div', 'player-placeholder', 'Loading movie/TV stream...'));

  if (!d.tmdbId) {
    destroyActivePlayer();
    els.playerFrameWrap.appendChild(el('div', 'player-placeholder', 'No TMDB ID available on JustWatch for this title.'));
    return;
  }

  const s = getSettings();
  const q = encodeURIComponent(s.defaultQuality || '720');
  const isTv = d.type === 'SHOW';
  const cfParam = server?.cdnFlag ? `&cf=${encodeURIComponent(server.cdnFlag)}` : '';
  const playUrl = `/api/v2/cinema/play?type=${isTv ? 'tv' : 'movie'}&tmdbId=${encodeURIComponent(d.tmdbId)}${isTv ? `&s=${encodeURIComponent(ep?.seasonNumber || 1)}&e=${encodeURIComponent(ep?.episodeNumber || 1)}` : ''}&q=${q}${cfParam}`;

  try {
    const json = await apiFetch(playUrl);
    if (state.view !== 'watch' || state.watchSeq !== watchToken || state.currentServer !== server) return;
    const extracted = json.data;
    state.servers = extracted.servers || [server];
    state.currentServer = state.servers.find(x => (x.cdnFlag || '') === (server?.cdnFlag || '')) || state.servers[0];
    els.serverSelect.innerHTML = '';
    state.servers.forEach((srv, i) => {
      const opt = el('option', '', srv.serverName);
      opt.value = String(i);
      if (srv === state.currentServer) opt.selected = true;
      els.serverSelect.appendChild(opt);
    });

    destroyActivePlayer();
    state.extracted = extracted;
    const resumeAt = state.resumeTime && state.resumeTime > 2 ? state.resumeTime : 0;
    state.resumeTime = null;

    const player = mountCustomPlayer({
      container: els.playerFrameWrap,
      extracted,
      audioType: 'sub',
      servers: state.servers,
      currentServer: state.currentServer,
      settings: s,
      resumeTime: resumeAt,
      onPersistSetting: patch => persistSettingsPatch(patch),
      onSwitchServer: async (srv, curTime) => {
        state.resumeTime = curTime;
        await mountCinemaServer(srv);
      },
      onProgress: (video, force) => reportProgress(video, force),
      onEnded: () => {
        if (getSettings().autoPlayNext && isTv) advanceEpisode(1);
      },
      onShowHud: (txt, sticky) => showSeekHud(txt, sticky),
      onHideHud: () => hideSeekHud(),
    });
    state.playerInstance = player;
    state.hls = player.hls;
  } catch (err) {
    if (state.currentServer !== server) return;
    destroyActivePlayer();
    els.playerFrameWrap.appendChild(el('div', 'player-placeholder', `Stream unavailable for this title: ${err.message}`));
  }
}

function mountIframe(server) {
  state.currentMode = 'iframe';
  destroyActivePlayer();
  els.captionSelect.hidden = true;
  els.qualitySelect.hidden = true;
  els.serverSelect.hidden = false;
  const href = safeUrl(server?.iframe);
  if (!href) return;
  const iframe = document.createElement('iframe');
  iframe.src = href;
  iframe.allow = 'autoplay; fullscreen; picture-in-picture';
  iframe.allowFullscreen = true;
  if (getSettings().sandboxIframe) {
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-presentation');
  }
  els.playerFrameWrap.appendChild(iframe);
}

function advanceEpisode(delta) {
  if (!state.currentEpisode || !state.episodes.length) return;
  const idx = state.episodes.indexOf(state.currentEpisode);
  const next = state.episodes[idx + delta];
  if (!next) return;
  if (state.currentAnime?.jwData) selectCinemaEpisode(next);
  else selectEpisode(next);
}

function renderDetailSheet() {
  const a = state.currentAnime;
  if (!a) return;
  els.detailSheet.hidden = false;
  els.animeDetailCard.innerHTML = '';
  const center = el('div', 'detail-info-col');
  const headWrap = el('div', 'detail-head-row');
  headWrap.appendChild(imgWithFallback(a.poster, 'detail-poster', a.title || ''));
  const headText = el('div', 'detail-head-text');
  headText.appendChild(el('h1', 'detail-title', a.title || 'Untitled'));
  if (a.japanese || a.alternativeTitle) headText.appendChild(el('p', 'detail-alt', a.japanese || a.alternativeTitle));

  const strip = el('div', 'meta-strip');
  if (a.type) strip.appendChild(el('span', 'chip chip-strong', a.type));
  if (a.rating) strip.appendChild(el('span', 'chip', a.rating));
  if (a.MAL_score) strip.appendChild(el('span', 'chip', `Score ${a.MAL_score}`));
  if (a.duration) strip.appendChild(el('span', 'chip', a.duration));
  headText.appendChild(strip);
  headWrap.appendChild(headText);
  center.appendChild(headWrap);

  if (a.synopsis) center.appendChild(el('p', 'detail-synopsis', a.synopsis));

  if (Array.isArray(a.genres) && a.genres.length) {
    const gr = el('div', 'genre-selector');
    a.genres.forEach(g => {
      const btn = el('button', 'chip', g);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.filterGenres = new Set([g.toLowerCase()]);
        switchView('browse');
        if (state.genres.length) {
          renderGenreChips();
          runFilter(1);
        }
      });
      gr.appendChild(btn);
    });
    center.appendChild(gr);
  }

  const dl = el('dl', 'meta-dl');
  const rm = a.jwData ? state.currentRichMeta : null;
  [
    ['Aired / Released', rm?.released || [a.aired?.from, a.aired?.to].filter(Boolean).join(' to ') || null],
    ['Status', rm?.status || a.status],
    ['Premiered', a.premiered],
    ['Network', rm?.network || null],
    ['Director', rm?.directors?.length ? rm.directors.join(', ') : null],
    ['Writers', rm?.writers?.length ? rm.writers.join(', ') : null],
    ['Country', rm?.countries?.length ? rm.countries.join(', ') : null],
    ['Original Title', rm?.originalTitle && rm.originalTitle !== a.title ? rm.originalTitle : null],
    ['Studios', Array.isArray(a.studios) && a.studios.length ? a.studios.join(', ') : null],
    ['Producers', Array.isArray(a.producers) && a.producers.length ? a.producers.slice(0, 4).join(', ') : (rm?.producers?.length ? rm.producers.slice(0, 4).join(', ') : null)],
    ['Episodes', a.jwData?.totalEpisodes ? `${a.jwData.totalEpisodes} (${a.jwData.totalSeasons || 1} season${(a.jwData.totalSeasons || 1) > 1 ? 's' : ''})` : (a.episodes?.eps ? String(a.episodes.eps) : null)],
  ].forEach(([k, v]) => {
    if (!v) return;
    const item = el('div');
    item.appendChild(el('dt', '', k));
    item.appendChild(el('dd', '', v));
    dl.appendChild(item);
  });
  center.appendChild(dl);
  if (rm?.awards) {
    center.appendChild(el('div', 'awards-banner', `Awards: ${rm.awards}`));
  }
  if (a.jwData) {
    const jwDetBtn = el('button', 'btn-outline', 'Where to Watch & Full Guide');
    jwDetBtn.type = 'button';
    jwDetBtn.style.alignSelf = 'flex-start';
    jwDetBtn.addEventListener('click', () => openJwDetailModal(a.jwData.id, a.jwData));
    center.appendChild(jwDetBtn);
  }
  els.animeDetailCard.appendChild(center);

  // Simple My List box
  const existing = activeProfile()?.watchlist?.[a.id];
  const box = el('div', 'tracker-box');
  box.appendChild(el('strong', '', 'Track this show'));

  const statusSel = el('select', 'select-input');
  [['none', 'Not in list'], ['watching', 'Watching'], ['plan', 'Plan to Watch'], ['completed', 'Completed'], ['on_hold', 'On Hold'], ['dropped', 'Dropped']].forEach(([val, label]) => {
    const o = el('option', '', label);
    o.value = val;
    if ((existing?.status || 'none') === val) o.selected = true;
    statusSel.appendChild(o);
  });
  box.appendChild(statusSel);

  const rateSel = el('select', 'select-input');
  rateSel.appendChild(el('option', '', 'No rating'));
  rateSel.firstChild.value = '';
  for (let i = 10; i >= 1; i--) {
    const o = el('option', '', `${i} / 10`);
    o.value = String(i);
    if (existing?.rating === i) o.selected = true;
    rateSel.appendChild(o);
  }
  box.appendChild(rateSel);

  const noteTa = el('textarea', 'textarea-input');
  noteTa.placeholder = 'Personal note...';
  noteTa.value = existing?.note || '';
  box.appendChild(noteTa);

  const saveBtn = el('button', 'btn-solid', 'Save');
  saveBtn.type = 'button';
  saveBtn.addEventListener('click', () => {
    const st = statusSel.value === 'none' && (rateSel.value || noteTa.value.trim()) ? 'watching' : statusSel.value;
    statusSel.value = st;
    saveWatchlistUpdate(a, st, rateSel.value ? Number(rateSel.value) : null, noteTa.value.trim());
  });
  box.appendChild(saveBtn);
  els.animeDetailCard.appendChild(box);

  const seasons = buildSeasonList(a);
  const hasMultipleSeasons = seasons.length > 1;
  els.watchSeasonSelectWrap.hidden = !hasMultipleSeasons;
  els.watchSeasonsBar.hidden = !hasMultipleSeasons;
  els.seasonsBlock.hidden = true; // Shown directly under player bar instead of buried below

  if (hasMultipleSeasons) {
    els.watchSeasonsLabel.textContent = `Seasons & Arcs (${seasons.length})`;
    const activeEntry = seasons.find(s => s.isActive);
    els.watchSeasonsCurrent.textContent = activeEntry ? activeEntry.title : a.title || '';

    els.watchSeasonSelect.innerHTML = '';
    seasons.forEach(s => {
      const opt = el('option', '', s.title);
      opt.value = s.id;
      if (s.isActive) opt.selected = true;
      els.watchSeasonSelect.appendChild(opt);
    });

    els.watchSeasonsStrip.innerHTML = '';
    seasons.forEach(s => {
      const card = el('button', `watch-season-card${s.isActive ? ' is-active' : ''}`);
      card.type = 'button';
      card.title = s.title;
      card.appendChild(imgWithFallback(s.poster, 'watch-season-poster', s.title));
      const meta = el('div', 'watch-season-meta');
      if (s.isActive) {
        meta.appendChild(el('span', 'watch-season-now', 'Now Watching'));
      } else {
        const tag = extractSeasonTag(s.title, s.type);
        if (tag || s.type) meta.appendChild(el('span', 'watch-season-tag', tag || s.type));
      }
      meta.appendChild(el('div', 'watch-season-title', s.title));
      if (s.alternativeTitle && s.alternativeTitle !== s.title) {
        meta.appendChild(el('div', 'watch-season-alt', s.alternativeTitle));
      }
      card.appendChild(meta);
      if (!s.isActive) bindIntentPrefetch(card, () => prefetchAnimeShow(s.id));
      card.addEventListener('click', () => {
        if (!s.isActive) openAnime(s.id);
      });
      els.watchSeasonsStrip.appendChild(card);
    });

    requestAnimationFrame(() => {
      const activeCard = els.watchSeasonsStrip.querySelector('.watch-season-card.is-active');
      activeCard?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
  }

  if (els.trailersBlock) els.trailersBlock.hidden = true;
  if (els.castFilterTabs) els.castFilterTabs.hidden = true;
  if (els.castMoreWrap) els.castMoreWrap.hidden = true;
  if (els.charactersHeading) els.charactersHeading.textContent = a.jwData ? 'Cast & Crew' : 'Characters & Cast';
  if (!a.jwData) {
    els.relatedBlock.hidden = !(a.related || []).length;
    renderGrid(els.relatedGrid, a.related || []);
    els.recommendedBlock.hidden = !(a.recommended || []).length;
    renderGrid(els.recommendedGrid, a.recommended || []);
  }
}

async function loadNextAir(id) {
  if (!id || String(id).startsWith('jw:')) {
    els.nextAirBlock.hidden = true;
    return;
  }
  const seq = ++state.nextAirSeq;
  try {
    const res = await apiFetch(`/api/v2/schedule/next/${encodeURIComponent(id)}`);
    if (seq !== state.nextAirSeq || state.currentAnime?.id !== id) return;
    if (!res.data?.airingAt) return;
    els.nextAirBlock.hidden = false;
    const airDate = new Date(res.data.airingAt);
    els.nextAirText.textContent = `Episode ${res.data.episode} airs ${airDate.toLocaleString()}`;
    const tick = () => {
      if (state.currentAnime?.id !== id) return;
      const diff = Math.max(0, Math.floor((airDate.getTime() - Date.now()) / 1000));
      els.nextAirCountdown.textContent = `${Math.floor(diff / 86400)}d ${Math.floor((diff % 86400) / 3600)}h ${Math.floor((diff % 3600) / 60)}m`;
    };
    tick();
    clearInterval(state.nextAirInterval);
    state.nextAirInterval = setInterval(tick, 30000);
  } catch {
    if (state.currentAnime?.id === id) els.nextAirBlock.hidden = true;
  }
}

function makeInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

function buildCinemaCastCard(person, isCrew = false) {
  const pId = `person:${String(person.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const followed = isFollowing(pId);
  const card = el('button', `cast-card${followed ? ' is-followed' : ''}`);
  card.type = 'button';
  if (person.imageUrl) {
    card.appendChild(imgWithFallback(person.imageUrl, 'cast-avatar', person.name || ''));
  } else {
    card.appendChild(el('div', 'cast-initials', makeInitials(person.name)));
  }
  const body = el('div', 'cast-body');
  body.appendChild(el('div', 'cast-name', `${person.name || 'Unknown'}${followed ? ' ★' : ''}`));
  body.appendChild(el('div', 'cast-role', isCrew ? (person.role || 'Crew') : (person.character || person.role || 'Cast')));
  card.appendChild(body);
  card.addEventListener('click', () => openCinemaPersonModal(person, pId, isCrew));
  return card;
}

async function openCinemaPersonModal(person, pId, isCrew = false) {
  openModal(person.name || 'Profile', el('div', 'empty-state', 'Loading biography...'));
  try {
    const res = await apiFetch(`/api/v2/cinema/person?name=${encodeURIComponent(person.name || '')}`);
    const d = res.data || {};
    const body = el('div');
    const top = el('div');
    top.style.cssText = 'display:flex;gap:18px;margin-bottom:18px;align-items:flex-start;flex-wrap:wrap;';
    const photo = d.imageUrl || person.imageUrl;
    if (photo) {
      const im = imgWithFallback(photo, 'detail-poster', person.name || '');
      im.style.width = '126px';
      im.style.flexShrink = '0';
      top.appendChild(im);
    } else {
      const init = el('div', 'cast-initials', makeInitials(person.name));
      init.style.cssText = 'width:126px;height:160px;font-size:32px;';
      top.appendChild(init);
    }
    const meta = el('div');
    meta.style.cssText = 'flex:1;min-width:220px;';
    const head = el('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;';
    head.appendChild(el('span', 'chip chip-strong', isCrew ? (person.role || 'Crew') : (person.character ? `as ${person.character}` : 'Cast')));
    const followBtn = el('button', isFollowing(pId) ? 'btn-solid' : 'btn-outline', isFollowing(pId) ? 'Following' : '+ Follow');
    followBtn.type = 'button';
    followBtn.addEventListener('click', async () => {
      const nowFollowing = await toggleFollow({
        id: pId,
        type: 'people',
        name: person.name || pId,
        imageUrl: photo || null,
        role: isCrew ? (person.role || 'Crew') : (person.character || 'Actor'),
        animeTitle: state.currentAnime?.title || null,
      });
      followBtn.className = nowFollowing ? 'btn-solid' : 'btn-outline';
      followBtn.textContent = nowFollowing ? 'Following' : '+ Follow';
    });
    head.appendChild(followBtn);
    meta.appendChild(head);
    if (d.description) meta.appendChild(el('p', 'detail-alt', d.description));
    meta.appendChild(el('p', 'detail-synopsis', d.bio || 'No biography summary found.'));
    if (d.wikiUrl) {
      const link = el('a', 'btn-outline', 'Wikipedia ↗');
      link.href = safeUrl(d.wikiUrl);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.cssText = 'display:inline-flex;margin-top:12px;';
      meta.appendChild(link);
    }
    top.appendChild(meta);
    body.appendChild(top);
    openModal(person.name || 'Profile', body);
  } catch (err) {
    openModal(person.name || 'Profile', el('div', 'empty-state', err.message));
  }
}

function renderCinemaCastAndDetails(meta) {
  if (!meta) return;
  const cast = meta.cast || [];
  const crewCombined = [
    ...(meta.directors || []).map(n => ({ name: n, role: 'Director' })),
    ...(meta.writers || []).map(n => ({ name: n, role: 'Writer' })),
    ...(meta.crew || []),
  ];
  const seenC = new Set();
  const crew = crewCombined.filter(c => {
    const k = `${String(c.name).toLowerCase()}|${String(c.role).toLowerCase()}`;
    if (seenC.has(k)) return false;
    seenC.add(k);
    return true;
  });

  if (els.charactersHeading) els.charactersHeading.textContent = `Cast & Crew (${cast.length + crew.length})`;
  els.charsPrevBtn.hidden = true;
  els.charsNextBtn.hidden = true;
  els.charsPageLabel.hidden = true;
  if (els.castFilterTabs) {
    els.castFilterTabs.hidden = !(cast.length && crew.length);
    els.castFilterTabs.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('is-active', b.dataset.castFilter === state.castFilter));
  }

  let items = [];
  if (state.castFilter === 'cast') items = cast.map(p => ({ p, isCrew: false }));
  else if (state.castFilter === 'crew') items = crew.map(p => ({ p, isCrew: true }));
  else items = [...cast.map(p => ({ p, isCrew: false })), ...crew.slice(0, 6).map(p => ({ p, isCrew: true }))];

  els.charactersBlock.hidden = items.length === 0;
  els.charactersGrid.className = 'cast-grid-rich';
  els.charactersGrid.innerHTML = '';

  const limit = state.castExpanded ? items.length : 12;
  items.slice(0, limit).forEach(({ p, isCrew }) => els.charactersGrid.appendChild(buildCinemaCastCard(p, isCrew)));

  if (els.castMoreWrap && els.castExpandBtn) {
    const hasMore = items.length > 12;
    els.castMoreWrap.hidden = !hasMore;
    els.castExpandBtn.textContent = state.castExpanded ? 'Show less' : `Show all ${items.length}`;
  }

  if (els.trailersBlock && els.trailersGrid) {
    const trailers = meta.trailers || [];
    els.trailersBlock.hidden = trailers.length === 0;
    els.trailersGrid.innerHTML = '';
    trailers.forEach(tr => {
      const a = el('a', 'trailer-card');
      a.href = `https://www.youtube.com/watch?v=${encodeURIComponent(tr.youtubeId)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const tw = el('div', 'trailer-thumb-wrap');
      tw.appendChild(imgWithFallback(tr.thumbUrl, '', tr.title));
      tw.appendChild(el('span', 'trailer-play-badge', '▶'));
      a.append(tw, el('div', 'trailer-title', tr.title || 'Trailer'));
      els.trailersGrid.appendChild(a);
    });
  }
}

async function loadCinemaRichMeta(d) {
  if (!d?.id && !d?.imdbId) return;
  const seq = ++state.richMetaSeq;
  const animeId = `jw:${d.id}`;
  els.charactersBlock.hidden = false;
  els.charactersGrid.className = 'cast-grid-rich';
  els.charactersGrid.innerHTML = '';
  els.charactersGrid.appendChild(el('div', 'empty-state', 'Loading full cast & details...'));
  try {
    const qs = new URLSearchParams({
      type: d.type === 'SHOW' ? 'tv' : 'movie',
      jwId: d.id || '',
      imdbId: d.imdbId || '',
      country: state.jwCountry,
    });
    const res = await apiFetch(`/api/v2/cinema/rich-meta?${qs.toString()}`);
    if (seq !== state.richMetaSeq || state.currentAnime?.id !== animeId) return;
    state.currentRichMeta = res.data;
    recordTitleMeta(animeId, {
      title: d.title,
      genres: d.genres,
      type: d.type === 'SHOW' ? 'TV Series' : 'Movie',
      year: d.releaseYear,
      score: d.imdbScore || d.tmdbScore,
      kind: 'jw',
      cast: (res.data?.cast || []).slice(0, 10).map(c => c.name),
    });
    renderDetailSheet();
    renderCinemaCastAndDetails(res.data);
  } catch {
    if (state.currentAnime?.id === animeId) els.charactersBlock.hidden = true;
  }
}

function renderSimilarCinema(d) {
  const candidates = [];
  const seen = new Set([`jw:${d.id}`]);
  const baseGenres = new Set((d.genres || []).map(normalizeGenreLabel).filter(Boolean));
  for (const item of [...(state.jwHomeItems || []), ...(state.jwItems || [])]) {
    const cid = `jw:${item.id}`;
    if (!item?.id || seen.has(cid)) continue;
    seen.add(cid);
    const overlap = (item.genres || []).map(normalizeGenreLabel).filter(g => baseGenres.has(g));
    const score = overlap.length * 2 + (Number(item.imdbScore) || 0) * 0.2;
    candidates.push({ item, score, overlap });
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, 8);
  els.relatedBlock.hidden = true;
  els.recommendedBlock.hidden = top.length === 0;
  els.recommendedGrid.innerHTML = '';
  top.forEach(({ item, overlap }) => {
    const reason = overlap.length ? `${overlap.slice(0, 2).map(prettyGenre).join(' · ')}` : (item.imdbScore ? `IMDb ★ ${Number(item.imdbScore).toFixed(1)}` : 'Similar pick');
    els.recommendedGrid.appendChild(buildJwCard(item, { cinema: true, reason }));
  });
}

function appendBioWithSpoilers(container, rawBio) {
  if (!rawBio) return;
  const doc = new DOMParser().parseFromString(String(rawBio), 'text/html');
  const text = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  if (!text) return;
  const p = el('p', 'detail-synopsis');
  const parts = text.split(/(~!.*?~!)/g);
  parts.forEach(part => {
    if (part.startsWith('~!') && part.endsWith('!~')) {
      const secret = part.slice(2, -2).trim();
      const chip = el('button', 'spoiler-chip', 'Show spoiler');
      chip.type = 'button';
      chip.addEventListener('click', () => {
        const revealed = chip.classList.toggle('is-revealed');
        chip.textContent = revealed ? secret : 'Show spoiler';
      });
      p.appendChild(chip);
    } else if (part) {
      p.appendChild(document.createTextNode(part));
    }
  });
  container.appendChild(p);
}

async function loadCharacters(id, page = 1) {
  if (!id || String(id).startsWith('jw:')) return;
  const seq = ++state.charsSeq;
  state.charsPage = page;
  els.charsPrevBtn.hidden = false;
  els.charsNextBtn.hidden = false;
  els.charsPageLabel.hidden = false;
  if (els.castFilterTabs) els.castFilterTabs.hidden = true;
  if (els.castMoreWrap) els.castMoreWrap.hidden = true;
  els.charactersGrid.className = 'characters-grid';
  try {
    const res = await apiFetch(`/api/v2/characters/${encodeURIComponent(id)}?page=${page}`);
    if (seq !== state.charsSeq || state.currentAnime?.id !== id) return;
    const items = res.data?.response || [];
    const info = res.data?.pageInfo || {};
    els.charactersBlock.hidden = !items.length;
    els.charsPageLabel.textContent = `${info.currentPage || page} / ${info.totalPages || 1}`;
    els.charsPrevBtn.disabled = page <= 1;
    els.charsNextBtn.disabled = !info.hasNextPage;
    els.charactersGrid.innerHTML = '';
    items.forEach(ch => {
      const chFollowed = ch.id && isFollowing(ch.id);
      const va = ch.voiceActors?.[0];
      const vaFollowed = va?.id && isFollowing(va.id);
      const card = el('div', `char-card${chFollowed || vaFollowed ? ' is-followed' : ''}`);
      const left = el('button', 'char-side');
      left.type = 'button';
      left.appendChild(imgWithFallback(ch.imageUrl, 'char-avatar', ch.name || ''));
      const lm = el('div');
      lm.style.minWidth = '0';
      const nameRow = el('div', 'char-name', ch.name || 'Unknown');
      if (chFollowed) nameRow.appendChild(el('span', 'char-followed-dot', '★'));
      lm.appendChild(nameRow);
      lm.appendChild(el('div', 'char-role', ch.role || ''));
      left.appendChild(lm);
      left.addEventListener('click', () => ch.id && openCharacterModal(ch.id));
      card.appendChild(left);

      if (va) {
        const right = el('button', 'char-side is-va');
        right.type = 'button';
        right.appendChild(imgWithFallback(va.imageUrl, 'char-avatar', va.name || ''));
        const rm = el('div');
        rm.style.minWidth = '0';
        const vRow = el('div', 'char-name', va.name || 'Unknown');
        if (vaFollowed) vRow.appendChild(el('span', 'char-followed-dot', '★'));
        rm.appendChild(vRow);
        rm.appendChild(el('div', 'char-role', va.cast || 'CV'));
        right.appendChild(rm);
        right.addEventListener('click', () => va.id && openCharacterModal(va.id));
        card.appendChild(right);
      }
      els.charactersGrid.appendChild(card);
    });
  } catch {
    els.charactersBlock.hidden = true;
  }
}

async function openCharacterModal(charId) {
  openModal('Loading...', el('div', 'empty-state', 'Loading profile...'));
  try {
    const res = await apiFetch(`/api/v2/character/${encodeURIComponent(charId)}`);
    const d = res.data;
    const isPerson = d.type === 'people' || String(charId).startsWith('people:');
    const body = el('div');

    const top = el('div');
    top.style.cssText = 'display:flex;gap:18px;margin-bottom:20px;align-items:flex-start;flex-wrap:wrap;';
    const im = imgWithFallback(d.imageUrl, 'detail-poster', d.name || '');
    im.style.width = '126px';
    im.style.flexShrink = '0';
    top.appendChild(im);

    const meta = el('div');
    meta.style.cssText = 'flex:1;min-width:220px;';
    const headRow = el('div');
    headRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px;';
    const tagRow = el('div');
    tagRow.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
    tagRow.appendChild(el('span', 'chip chip-strong', isPerson ? 'Voice Actor / Staff' : 'Character'));
    if (d.japanese) tagRow.appendChild(el('span', 'profile-handle', d.japanese));
    headRow.appendChild(tagRow);

    const followBtn = el(
      'button',
      isFollowing(charId) ? 'btn-solid' : 'btn-outline',
      isFollowing(charId) ? 'Following' : '+ Follow'
    );
    followBtn.type = 'button';
    followBtn.addEventListener('click', async () => {
      const nowFollowing = await toggleFollow({
        id: charId,
        type: isPerson ? 'people' : 'character',
        name: d.name || charId,
        japanese: d.japanese || null,
        imageUrl: d.imageUrl || null,
        role: isPerson ? 'Voice Actor' : (d.animeAppearances?.[0]?.role || 'Character'),
        animeTitle:
          d.animeAppearances?.[0]?.title ||
          d.voiceActingRoles?.[0]?.anime?.title ||
          state.currentAnime?.title ||
          null,
      });
      followBtn.className = nowFollowing ? 'btn-solid' : 'btn-outline';
      followBtn.textContent = nowFollowing ? 'Following' : '+ Follow';
    });
    headRow.appendChild(followBtn);
    meta.appendChild(headRow);
    appendBioWithSpoilers(meta, d.bio);
    top.appendChild(meta);
    body.appendChild(top);

    // Character -> Voice Actors
    if (Array.isArray(d.voiceActors) && d.voiceActors.length) {
      body.appendChild(el('span', 'eyebrow', 'Voice Actors'));
      const vaRow = el('div', 'role-list');
      vaRow.style.marginBottom = '18px';
      d.voiceActors.slice(0, 6).forEach(va => {
        const rr = el('div', 'role-row');
        const btn = el('button', 'role-side');
        btn.type = 'button';
        btn.appendChild(imgWithFallback(va.imageUrl, '', va.name || ''));
        const tw = el('div');
        tw.appendChild(el('div', 'continue-title', va.name || 'Unknown'));
        tw.appendChild(el('div', 'char-role', va.language || 'CV'));
        btn.appendChild(tw);
        btn.addEventListener('click', () => va.id && openCharacterModal(va.id));
        rr.appendChild(btn);
        vaRow.appendChild(rr);
      });
      body.appendChild(vaRow);
    }

    // Character -> Appears In
    if (Array.isArray(d.animeAppearances) && d.animeAppearances.length) {
      body.appendChild(el('span', 'eyebrow', 'Appears In'));
      const g = el('div', 'poster-grid');
      g.style.marginTop = '10px';
      d.animeAppearances.slice(0, 12).forEach(item => {
        const c = buildAnimeCard(item);
        c.addEventListener('click', closeModal);
        g.appendChild(c);
      });
      body.appendChild(g);
    }

    // Voice Actor / Staff -> What They're Working On
    if (Array.isArray(d.voiceActingRoles) && d.voiceActingRoles.length) {
      body.appendChild(el('span', 'eyebrow', `Projects & Roles (${d.voiceActingRoles.length})`));
      const rl = el('div', 'role-list');
      d.voiceActingRoles.slice(0, 20).forEach(role => {
        const rr = el('div', 'role-row');
        const animeBtn = el('button', 'role-side');
        animeBtn.type = 'button';
        animeBtn.appendChild(imgWithFallback(role.anime?.poster, '', role.anime?.title || ''));
        const aw = el('div');
        aw.appendChild(el('div', 'continue-title', role.anime?.title || 'Untitled'));
        aw.appendChild(el('div', 'char-role', role.anime?.typeAndYear || ''));
        animeBtn.appendChild(aw);
        animeBtn.addEventListener('click', () => {
          closeModal();
          if (role.anime?.id) openAnime(role.anime.id);
        });
        rr.appendChild(animeBtn);

        if (role.character?.name) {
          const chBtn = el('button', 'role-side is-right');
          chBtn.type = 'button';
          chBtn.appendChild(imgWithFallback(role.character?.imageUrl, '', role.character?.name));
          const cw = el('div');
          cw.appendChild(el('div', 'continue-title', role.character.name));
          cw.appendChild(el('div', 'char-role', role.character.role || ''));
          chBtn.appendChild(cw);
          chBtn.addEventListener('click', () => role.character?.id && openCharacterModal(role.character.id));
          rr.appendChild(chBtn);
        }
        rl.appendChild(rr);
      });
      body.appendChild(rl);
    }

    openModal(d.name || 'Profile', body);
  } catch (err) {
    openModal('Error', el('div', 'empty-state', err.message));
  }
}

/* ---------- Library & Downloads ---------- */
function renderLibrary() {
  const p = activeProfile();
  if (!p) return;
  els.libraryTabs.querySelectorAll('.u-tab').forEach(b => b.classList.toggle('is-active', b.dataset.lib === state.libraryTab));
  els.clearHistoryBtn.hidden = state.libraryTab !== 'history';
  els.libraryContent.innerHTML = '';

  if (state.libraryTab === 'continue') {
    const items = Object.values(p.progress || {}).sort((a, b) => b.updatedAt - a.updatedAt);
    if (!items.length) { els.libraryContent.appendChild(el('div', 'empty-state', 'Nothing in progress yet.')); return; }
    const g = el('div', 'continue-row');
    items.forEach(item => g.appendChild(buildContinueCard(item)));
    els.libraryContent.appendChild(g);
    return;
  }

  if (state.libraryTab === 'favorites') {
    const favs = p.favorites || [];
    if (!favs.length) { els.libraryContent.appendChild(el('div', 'empty-state', 'No favorites yet.')); return; }
    const g = el('div', 'poster-grid');
    favs.forEach(item => {
      const node = String(item.id || '').startsWith('jw:')
        ? buildJwCard({ ...item, id: String(item.id).slice(3), type: /series|tv|show/i.test(item.type || '') ? 'SHOW' : 'MOVIE' })
        : buildAnimeCard(item);
      g.appendChild(node);
    });
    els.libraryContent.appendChild(g);
    return;
  }

  if (state.libraryTab === 'following') {
    const all = p.following || [];
    const bar = el('div', 'day-tabs');
    [['all', 'All'], ['character', 'Characters'], ['people', 'Voice Actors']].forEach(([val, lbl]) => {
      const b = el('button', `btn-outline${state.followingFilter === val ? ' is-active' : ''}`, lbl);
      b.type = 'button';
      b.addEventListener('click', () => {
        state.followingFilter = val;
        renderLibrary();
      });
      bar.appendChild(b);
    });
    els.libraryContent.appendChild(bar);

    const shown = state.followingFilter === 'all' ? all : all.filter(x => x.type === state.followingFilter);
    if (!shown.length) {
      els.libraryContent.appendChild(el('div', 'empty-state', 'Follow characters or voice actors from any show page to track their work.'));
      return;
    }
    const g = el('div', 'following-grid');
    shown.forEach(f => {
      const card = el('button', 'follow-card');
      card.type = 'button';
      card.appendChild(imgWithFallback(f.imageUrl, '', f.name));
      card.appendChild(el('div', 'card-title', f.name));
      card.appendChild(el('div', 'card-sub', [f.type === 'people' ? 'Voice Actor' : 'Character', f.animeTitle].filter(Boolean).join(' · ')));
      card.addEventListener('click', () => openCharacterModal(f.id));
      g.appendChild(card);
    });
    els.libraryContent.appendChild(g);
    return;
  }

  if (state.libraryTab === 'history') {
    const hist = p.history || [];
    if (!hist.length) { els.libraryContent.appendChild(el('div', 'empty-state', 'No history yet.')); return; }
    const list = el('div', 'history-list');
    hist.forEach(h => {
      const row = el('div', 'history-row');
      row.appendChild(imgWithFallback(h.poster, '', h.title));
      const info = el('div');
      info.appendChild(el('div', 'continue-title', h.title));
      info.appendChild(el('div', 'continue-meta', `EP ${h.episodeNumber} · ${h.audioType.toUpperCase()}`));
      row.appendChild(info);
      row.appendChild(el('span', 'section-meta', new Date(h.watchedAt).toLocaleDateString()));
      const b = el('button', 'btn-outline', 'Watch');
      b.type = 'button';
      b.addEventListener('click', () => openAnime(h.animeId, { episodeId: h.episodeId, audioType: h.audioType }));
      row.appendChild(b);
      list.appendChild(row);
    });
    els.libraryContent.appendChild(list);
    return;
  }

  const entries = Object.values(p.watchlist || {}).filter(x => x.status === state.libraryTab);
  if (!entries.length) { els.libraryContent.appendChild(el('div', 'empty-state', 'Nothing here yet.')); return; }
  const g = el('div', 'poster-grid');
  entries.forEach(item => g.appendChild(buildAnimeCard(item, item.rating ? `${item.rating}/10` : null)));
  els.libraryContent.appendChild(g);
}

async function loadDownloads() {
  try {
    const res = await apiFetch('/api/v2/downloads');
    state.downloads = Array.isArray(res.data) ? res.data : [];
    const active = state.downloads.filter(d => d.status === 'downloading' || d.status === 'queued').length;
    els.downloadsNavCount.hidden = active === 0;
    els.downloadsNavCount.textContent = String(active);
    if (els.mobileDownloadsCount) {
      els.mobileDownloadsCount.hidden = active === 0;
      els.mobileDownloadsCount.textContent = String(active);
    }
    if (state.view === 'downloads') renderDownloads();
    if (active > 0 && !state.downloadsPollTimer) state.downloadsPollTimer = setInterval(loadDownloads, 1500);
    else if (active === 0 && state.downloadsPollTimer) { clearInterval(state.downloadsPollTimer); state.downloadsPollTimer = null; }
  } catch { /* ignore */ }
}

function renderDownloads() {
  els.downloadsList.innerHTML = '';
  if (!state.downloads.length) {
    els.downloadsList.appendChild(el('div', 'empty-state', 'No downloads yet. Click Download on any episode.'));
    return;
  }
  state.downloads.forEach(d => {
    const card = el('div', 'dl-card');
    card.appendChild(imgWithFallback(d.poster, 'dl-thumb', d.animeTitle));
    const body = el('div');
    body.style.minWidth = '0';
    body.appendChild(el('div', 'dl-title', `${d.animeTitle} — EP ${d.episodeNumber}`));
    const meta = [d.status.toUpperCase(), d.audioType.toUpperCase(), `${d.quality}p`, d.status === 'downloading' ? `${d.progress}%` : null, d.downloadedBytes ? formatBytes(d.downloadedBytes) : null].filter(Boolean).join(' · ');
    body.appendChild(el('div', 'dl-meta', d.error ? `${meta} — ${d.error}` : meta));
    const bar = el('div', 'progress-track');
    const fill = el('div', 'progress-fill');
    fill.style.width = `${d.status === 'completed' ? 100 : d.progress || 0}%`;
    bar.appendChild(fill);
    body.appendChild(bar);
    card.appendChild(body);

    const actions = el('div', 'dl-actions');
    if (d.status === 'completed' && d.fileName) {
      const play = el('button', 'btn-solid', 'Play');
      play.type = 'button';
      play.addEventListener('click', () => {
        const video = el('video', 'modal-video');
        video.controls = true;
        video.autoplay = true;
        video.src = `/api/v2/downloads/${encodeURIComponent(d.id)}/file?inline=1`;
        if (d.subFileName) {
          const track = document.createElement('track');
          track.kind = 'subtitles';
          track.label = 'English';
          track.default = true;
          track.src = `/api/v2/downloads/${encodeURIComponent(d.id)}/sub`;
          video.appendChild(track);
        }
        openModal(`${d.animeTitle} — EP ${d.episodeNumber}`, video);
        video.play().catch(() => {});
      });
      actions.appendChild(play);
      const saveMp4 = el('a', 'btn-outline', 'Save MP4');
      saveMp4.href = `/api/v2/downloads/${encodeURIComponent(d.id)}/file`;
      actions.appendChild(saveMp4);
      if (d.subFileName) {
        const saveSub = el('a', 'btn-outline', 'Subs');
        saveSub.href = `/api/v2/downloads/${encodeURIComponent(d.id)}/sub`;
        actions.appendChild(saveSub);
      }
    }
    if (d.status === 'downloading' || d.status === 'queued') {
      const c = el('button', 'btn-outline', 'Cancel');
      c.type = 'button';
      c.addEventListener('click', async () => {
        await apiFetch(`/api/v2/downloads/${encodeURIComponent(d.id)}/cancel`, { method: 'POST' });
        loadDownloads();
      });
      actions.appendChild(c);
    }
    const del = el('button', 'btn-outline', 'Delete');
    del.type = 'button';
    del.addEventListener('click', async () => {
      await apiFetch(`/api/v2/downloads/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
      loadDownloads();
    });
    actions.appendChild(del);
    card.appendChild(actions);
    els.downloadsList.appendChild(card);
  });
}

/* ---------- Modal & Cinema Show Showcase ("More Info") ---------- */
function openModal(title, node, opts = {}) {
  const card = els.modalBackdrop.querySelector('.modal-card');
  if (card) card.classList.toggle('is-cinema', Boolean(opts.cinema));
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = '';
  els.modalBody.appendChild(node);
  els.modalBackdrop.hidden = false;
}
function closeModal() {
  els.modalBody.querySelectorAll('video, audio').forEach(v => {
    try {
      v.pause();
      v.autoplay = false;
      v.removeAttribute('src');
      v.innerHTML = '';
      v.load();
    } catch { /* ignore */ }
  });
  els.modalBody.querySelectorAll('iframe').forEach(f => {
    try { f.src = 'about:blank'; } catch { /* ignore */ }
  });
  const card = els.modalBackdrop.querySelector('.modal-card');
  if (card) card.classList.remove('is-cinema');
  els.modalBackdrop.hidden = true;
  els.modalBody.innerHTML = '';
}

async function openShowPreviewModal(animeId, stub = null) {
  if (!animeId) return;
  openModal(stub?.title || 'Loading...', el('div', 'empty-state', 'Loading show details...'), { cinema: true });
  try {
    const [detailRes, epsRes, charsRes] = await Promise.all([
      apiFetch(`/api/v2/anime/${encodeURIComponent(animeId)}`),
      apiFetch(`/api/v2/episodes/${encodeURIComponent(animeId)}`).catch(() => ({ data: [] })),
      apiFetch(`/api/v2/characters/${encodeURIComponent(animeId)}?page=1`).catch(() => ({ data: { response: [] } })),
    ]);
    const a = detailRes.data;
    const eps = Array.isArray(epsRes.data) ? epsRes.data : [];
    const chars = charsRes.data?.response || [];

    const spotlightMatch = (state.home?.spotlight || []).find(s => s.id === a.id);
    const heroImgSrc = spotlightMatch?.poster || stub?.poster || a.poster;

    const p = activeProfile();
    const savedProg = p?.progress?.[a.id] || (p ? getLocalProgress(p.id, a.id) : null);
    const existingWl = p?.watchlist?.[a.id];

    const root = el('div', 'cinema-modal');

    // Full-bleed banner header
    const banner = el('div', 'cinema-modal-banner');
    if (heroImgSrc) banner.appendChild(imgWithFallback(heroImgSrc, 'cinema-modal-bg', a.title || '', { eager: true }));
    banner.appendChild(el('div', 'cinema-modal-scrim'));

    const closeBtn = el('button', 'cinema-modal-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close preview');
    closeBtn.addEventListener('click', closeModal);
    banner.appendChild(closeBtn);

    const bannerBody = el('div', 'cinema-modal-banner-body');
    const kind = String(a.type || 'SERIES').toUpperCase();
    const lk = el('div', 'hero-k-lockup');
    lk.appendChild(el('span', 'hero-k-mark'));
    lk.appendChild(el('span', 'hero-k-text', kind));
    bannerBody.appendChild(lk);

    bannerBody.appendChild(el('h2', 'cinema-modal-title', a.title || 'Untitled'));
    if (a.japanese || a.alternativeTitle) {
      bannerBody.appendChild(el('div', 'cinema-modal-alt', a.japanese || a.alternativeTitle));
    }

    const actions = el('div', 'cinema-modal-actions');
    const playBtn = el('button', 'btn-hero-play');
    playBtn.type = 'button';
    const playTxt =
      savedProg?.episodeId
        ? `Resume EP ${savedProg.episodeNumber} · ${formatTime(savedProg.currentTime)}`
        : eps.length > 0
          ? `Play EP ${eps[0].episodeNumber}`
          : 'Watch Now';
    playBtn.innerHTML = `${SVG_PLAY_TRI}<span>${playTxt}</span>`;
    playBtn.addEventListener('click', () => {
      closeModal();
      openAnime(a.id);
    });

    const favNow = isFavorited(a.id);
    const favBtn = el('button', `btn-hero-circle${favNow ? ' is-active' : ''}`, favNow ? '✓' : '+');
    favBtn.type = 'button';
    favBtn.title = favNow ? 'Favorited' : 'Add to Favorites';
    favBtn.addEventListener('click', async () => {
      await toggleFavorite(a);
      const nextFav = isFavorited(a.id);
      favBtn.classList.toggle('is-active', nextFav);
      favBtn.textContent = nextFav ? '✓' : '+';
    });

    const listSel = el('select', 'select-input select-compact cinema-modal-select');
    listSel.setAttribute('aria-label', 'Watchlist status');
    [
      ['none', '+ My List'],
      ['watching', 'Watching'],
      ['plan', 'Plan to Watch'],
      ['completed', 'Completed'],
      ['on_hold', 'On Hold'],
      ['dropped', 'Dropped'],
    ].forEach(([val, lbl]) => {
      const o = el('option', '', lbl);
      o.value = val;
      if ((existingWl?.status || 'none') === val) o.selected = true;
      listSel.appendChild(o);
    });
    listSel.addEventListener('change', () => {
      saveWatchlistUpdate(a, listSel.value, existingWl?.rating ?? null, existingWl?.note || '');
    });

    actions.append(playBtn, favBtn, listSel);
    bannerBody.appendChild(actions);
    banner.appendChild(bannerBody);
    root.appendChild(banner);

    // Rich details body
    const body = el('div', 'cinema-modal-content');

    const metaGrid = el('div', 'cinema-modal-meta-grid');
    const synCol = el('div');
    const tele = el('div', 'hero-telemetry');
    [
      a.MAL_score ? `Score ${a.MAL_score}` : null,
      a.aired?.from || null,
      a.rating || null,
      a.duration || null,
      eps.length ? `${eps.length} Episodes` : null,
    ]
      .filter(Boolean)
      .forEach(part => tele.appendChild(el('span', '', part)));
    synCol.appendChild(tele);
    if (a.synopsis) synCol.appendChild(el('p', 'cinema-modal-synopsis', a.synopsis));
    metaGrid.appendChild(synCol);

    const factsCol = el('div', 'cinema-modal-facts');
    if (a.status) {
      const row = el('div', 'cinema-fact');
      row.append(el('span', '', 'Status'), el('strong', '', a.status));
      factsCol.appendChild(row);
    }
    if (Array.isArray(a.studios) && a.studios.length) {
      const row = el('div', 'cinema-fact');
      row.append(el('span', '', 'Studios'), el('strong', '', a.studios.join(', ')));
      factsCol.appendChild(row);
    }
    if (Array.isArray(a.genres) && a.genres.length) {
      const row = el('div', 'cinema-fact');
      row.appendChild(el('span', '', 'Genres'));
      const gWrap = el('div', 'genre-selector');
      a.genres.forEach(g => {
        const gb = el('button', 'chip', g);
        gb.type = 'button';
        gb.addEventListener('click', () => {
          closeModal();
          state.filterGenres = new Set([g.toLowerCase()]);
          switchView('browse');
          if (state.genres.length) {
            renderGenreChips();
            runFilter(1);
          }
        });
        gWrap.appendChild(gb);
      });
      row.appendChild(gWrap);
      factsCol.appendChild(row);
    }
    metaGrid.appendChild(factsCol);
    body.appendChild(metaGrid);

    // Seasons & Arcs inside preview
    const seasons = buildSeasonList(a);
    if (seasons.length > 1) {
      const sWrap = el('div', 'cinema-modal-section');
      sWrap.appendChild(el('div', 'cinema-modal-section-title', `Seasons & Arcs (${seasons.length})`));
      const strip = el('div', 'watch-seasons-strip');
      seasons.forEach(s => {
        const sc = el('button', `watch-season-card${s.isActive ? ' is-active' : ''}`);
        sc.type = 'button';
        sc.appendChild(imgWithFallback(s.poster, 'watch-season-poster', s.title));
        const m = el('div', 'watch-season-meta');
        if (s.isActive) m.appendChild(el('span', 'watch-season-now', 'Viewing'));
        m.appendChild(el('div', 'watch-season-title', s.title));
        if (s.alternativeTitle && s.alternativeTitle !== s.title) m.appendChild(el('div', 'watch-season-alt', s.alternativeTitle));
        sc.appendChild(m);
        sc.addEventListener('click', () => {
          if (!s.isActive) openShowPreviewModal(s.id, s);
        });
        strip.appendChild(sc);
      });
      sWrap.appendChild(strip);
      body.appendChild(sWrap);
    }

    // Episode quick-jump preview
    if (eps.length > 0) {
      const eWrap = el('div', 'cinema-modal-section');
      const eHead = el('div', 'cinema-modal-section-head');
      eHead.appendChild(el('div', 'cinema-modal-section-title', `Episodes (${eps.length})`));
      const allBtn = el('button', 'btn-link', 'Open full episode list →');
      allBtn.type = 'button';
      allBtn.addEventListener('click', () => {
        closeModal();
        openAnime(a.id);
      });
      eHead.appendChild(allBtn);
      eWrap.appendChild(eHead);

      const eList = el('div', 'cinema-modal-ep-list');
      eps.slice(0, 8).forEach(ep => {
        const row = el('button', 'cinema-modal-ep-row');
        row.type = 'button';
        row.appendChild(el('span', 'ep-num', String(ep.episodeNumber).padStart(2, '0')));
        row.appendChild(el('span', 'cinema-modal-ep-title', ep.title || `Episode ${ep.episodeNumber}`));
        if (ep.isFiller) row.appendChild(el('span', 'ep-flag', 'Filler'));
        row.addEventListener('click', () => {
          closeModal();
          openAnime(a.id, { episodeId: ep.id });
        });
        eList.appendChild(row);
      });
      eWrap.appendChild(eList);
      body.appendChild(eWrap);
    }

    // Top Cast strip
    if (chars.length > 0) {
      const cWrap = el('div', 'cinema-modal-section');
      cWrap.appendChild(el('div', 'cinema-modal-section-title', 'Cast & Characters'));
      const cGrid = el('div', 'cinema-modal-cast');
      chars.slice(0, 6).forEach(ch => {
        const pill = el('button', 'cinema-cast-chip');
        pill.type = 'button';
        pill.appendChild(imgWithFallback(ch.imageUrl, '', ch.name || ''));
        const tw = el('div');
        tw.appendChild(el('div', 'continue-title', ch.name || 'Unknown'));
        tw.appendChild(el('div', 'char-role', ch.role || ''));
        pill.appendChild(tw);
        pill.addEventListener('click', () => ch.id && openCharacterModal(ch.id));
        cGrid.appendChild(pill);
      });
      cWrap.appendChild(cGrid);
      body.appendChild(cWrap);
    }

    root.appendChild(body);
    openModal(a.title || 'Details', root, { cinema: true });
  } catch (err) {
    openModal('Error', el('div', 'empty-state', err.message));
  }
}

/* ---------- Event Listeners ---------- */
els.welcomeGuestBtn.addEventListener('click', async () => {
  const existingGuest = state.profiles.find(p => p.id === 'default' || p.name.toLowerCase().includes('guest'));
  if (existingGuest) {
    await apiFetch(`/api/v2/profiles/${encodeURIComponent(existingGuest.id)}/activate`, { method: 'POST' });
    state.activeProfileId = existingGuest.id;
  } else {
    const res = await apiFetch('/api/v2/profiles', {
      method: 'POST',
      body: JSON.stringify({ name: 'Guest', handle: '@guest', avatarBadge: 'avatars/luffy.jpg' }),
    });
    state.profiles.push(res.data.profile);
    state.activeProfileId = res.data.activeProfileId;
  }
  enterApp();
});
els.welcomeNameInput.addEventListener('input', () => {
  els.welcomePreviewName.textContent = els.welcomeNameInput.value.trim() || 'New Viewer';
});
els.welcomeBackBtn.addEventListener('click', () => {
  els.welcomeCreateForm.hidden = true;
  els.welcomePickerPanel.hidden = false;
  renderWelcomeProfilesRow();
});
els.welcomeCreateForm.addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const res = await apiFetch('/api/v2/profiles', {
      method: 'POST',
      body: JSON.stringify({
        name: els.welcomeNameInput.value.trim(),
        handle: els.welcomeHandleInput.value.trim() || undefined,
        avatarBadge: state.welcomeIcon || 'avatars/luffy.jpg',
        profileBadges: state.badges.slice(0, 2).map(b => b.file),
      }),
    });
    state.profiles.push(res.data.profile);
    state.activeProfileId = res.data.activeProfileId;
    els.welcomeNameInput.value = '';
    els.welcomeHandleInput.value = '';
    enterApp();
    toast(`Welcome, ${res.data.profile.name}`);
  } catch (err) {
    toast(err.message);
  }
});

els.signOutBtn.addEventListener('click', () => {
  sessionStorage.removeItem(SESSION_KEY);
  showWelcomeGate();
});

els.brandBtn.addEventListener('click', () => switchView('discover'));
els.mobileBrandBtn?.addEventListener('click', () => switchView('discover'));
els.railSearchBtn?.addEventListener('click', openSearchOverlay);
els.mobileSearchBtn?.addEventListener('click', openSearchOverlay);
els.closeSearchBtn?.addEventListener('click', closeSearchOverlay);
els.searchOverlay?.addEventListener('click', e => {
  if (e.target === els.searchOverlay) closeSearchOverlay();
});
els.searchQuickGenres?.addEventListener('click', e => {
  const b = e.target.closest('[data-quick-genre]');
  if (!b) return;
  closeSearchOverlay();
  state.filterGenres = new Set([b.dataset.quickGenre]);
  switchView('browse');
  if (state.genres.length) {
    renderGenreChips();
    runFilter(1);
  }
});
els.searchModeAll?.addEventListener('click', () => setSearchMode('all'));
els.searchModeAnime?.addEventListener('click', () => setSearchMode('anime'));
els.searchModeJw?.addEventListener('click', () => setSearchMode('jw'));

els.jwSearchForm?.addEventListener('submit', e => {
  e.preventDefault();
  state.jwQuery = els.jwSearchInput.value.trim();
  loadJwCatalog(true);
});
els.jwClearSearchBtn?.addEventListener('click', () => {
  state.jwQuery = '';
  els.jwSearchInput.value = '';
  loadJwCatalog(true);
});
els.jwTypeToggle?.addEventListener('click', e => {
  const b = e.target.closest('[data-jw-type]');
  if (!b) return;
  state.jwType = b.dataset.jwType;
  els.jwTypeToggle.querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('is-active', x === b));
  loadJwCatalog(true);
});
els.jwCountrySelect?.addEventListener('change', async () => {
  state.jwCountry = els.jwCountrySelect.value;
  state.jwProvider = '';
  await loadJwProviders();
  loadJwCatalog(true);
  loadJwHomeShelf();
});
els.jwLoadMoreBtn?.addEventListener('click', () => loadJwCatalog(false));

els.railScheduleBtn?.addEventListener('click', () => {
  switchView('discover');
  requestAnimationFrame(() => {
    els.scheduleSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});
els.backHomeBtn.addEventListener('click', () => { void goBack(); });
els.watchSeasonSelect.addEventListener('change', () => {
  const nextId = els.watchSeasonSelect.value;
  if (!nextId) return;
  if (state.currentAnime?.jwData) {
    const targetSeason = (state.currentAnime.jwData.seasons || []).find(s => String(s.seasonNumber) === nextId);
    if (targetSeason) loadJwWatchSeason(state.currentAnime.jwData, targetSeason);
    return;
  }
  if (nextId !== state.currentAnime?.id) openAnime(nextId);
});

// Touch swipe support on hero spotlight carousel
(() => {
  let startX = 0;
  let startY = 0;
  els.heroSection.addEventListener('touchstart', e => {
    if (!e.touches.length) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });
  els.heroSection.addEventListener('touchend', e => {
    const list = getCombinedSpotlightList();
    const count = list.length;
    if (count <= 1 || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      state.spotlightIndex = dx < 0 ? (state.spotlightIndex + 1) % count : (state.spotlightIndex - 1 + count) % count;
      renderSpotlight();
    }
  }, { passive: true });
})();
document.querySelectorAll('[data-nav]').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.nav)));
document.querySelectorAll('[data-goto-library]').forEach(btn => btn.addEventListener('click', () => {
  state.libraryTab = btn.dataset.gotoLibrary;
  switchView('library');
}));

document.querySelectorAll('.scroll-arrow').forEach(btn => {
  btn.addEventListener('click', () => {
    const row = $(btn.dataset.scrollTarget);
    if (row) row.scrollBy({ left: Number(btn.dataset.dir) * 580, behavior: 'smooth' });
  });
});

els.randomBtn.addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/v2/random');
    if (res.data?.id) openAnime(res.data.id);
  } catch (err) {
    toast(err.message);
  }
});

els.loadMoreAiringBtn.addEventListener('click', () => loadMoreCategory('top-airing', 'airingPage', 'airingItems', els.airingGrid, els.loadMoreAiringBtn));
els.loadMorePopularBtn.addEventListener('click', () => loadMoreCategory('most-popular', 'popularPage', 'popularItems', els.popularGrid, els.loadMorePopularBtn));
els.loadMoreMoviesBtn.addEventListener('click', () => loadMoreCategory('movie', 'moviesPage', 'moviesItems', els.moviesGrid, els.loadMoreMoviesBtn));

els.newsPrevBtn.addEventListener('click', () => loadNews(Math.max(1, state.newsPage - 1)));
els.newsNextBtn.addEventListener('click', () => loadNews(state.newsPage + 1));

els.filterForm.addEventListener('submit', e => { e.preventDefault(); runFilter(1); });
els.resetFiltersBtn.addEventListener('click', () => {
  els.filterType.value = 'all';
  els.filterStatus.value = 'all';
  els.filterLanguage.value = 'all';
  els.filterSort.value = 'most-watched';
  state.filterGenres.clear();
  renderGenreChips();
  runFilter(1);
});

els.prevEpBtn.addEventListener('click', () => advanceEpisode(-1));
els.nextEpBtn.addEventListener('click', () => advanceEpisode(1));
els.audioSubBtn.addEventListener('click', () => {
  const cur = state.playerInstance?.video?.currentTime || 0;
  state.audioType = 'sub';
  if (cur > 2) state.resumeTime = cur;
  persistSettingsPatch({ defaultAudio: 'sub' });
  state.currentEpisode && loadServers(state.currentEpisode.id, 'sub');
});
els.audioDubBtn.addEventListener('click', () => {
  const cur = state.playerInstance?.video?.currentTime || 0;
  state.audioType = 'dub';
  if (cur > 2) state.resumeTime = cur;
  persistSettingsPatch({ defaultAudio: 'dub' });
  state.currentEpisode && loadServers(state.currentEpisode.id, 'dub');
});
els.qualitySelect.addEventListener('change', () => { if (state.hls) state.hls.currentLevel = Number(els.qualitySelect.value); });
els.captionSelect.addEventListener('change', () => {
  const v = els.playerFrameWrap.querySelector('video');
  if (!v) return;
  const sel = Number(els.captionSelect.value);
  for (let i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = i === sel ? 'showing' : 'hidden';
});
els.serverSelect.addEventListener('change', () => {
  const srv = state.servers[Number(els.serverSelect.value)];
  if (!srv) return;
  const cur = state.playerInstance?.video?.currentTime || 0;
  if (cur > 2) state.resumeTime = cur;
  if (state.currentAnime?.jwData || srv.mode === 'cinema') mountCinemaServer(srv);
  else mountServer(srv);
});
els.algoToggleBtn?.addEventListener('click', () => {
  const willOpen = els.algoPanel.hidden;
  els.algoPanel.hidden = !willOpen;
  els.algoToggleBtn.setAttribute('aria-expanded', String(willOpen));
});
els.algoModes?.addEventListener('click', e => {
  const b = e.target.closest('[data-algo-mode]');
  if (!b) return;
  state.algoMode = b.dataset.algoMode;
  renderForYouShelf();
});
els.castFilterTabs?.addEventListener('click', e => {
  const b = e.target.closest('[data-cast-filter]');
  if (!b) return;
  state.castFilter = b.dataset.castFilter;
  state.castExpanded = false;
  if (state.currentRichMeta) renderCinemaCastAndDetails(state.currentRichMeta);
});
els.castExpandBtn?.addEventListener('click', () => {
  state.castExpanded = !state.castExpanded;
  if (state.currentRichMeta) renderCinemaCastAndDetails(state.currentRichMeta);
});
els.watchFavBtn.addEventListener('click', () => toggleFavorite(state.currentAnime));
els.downloadEpBtn.addEventListener('click', async () => {
  if (!state.currentAnime || !state.currentEpisode || !isDirectExtractable(state.currentServer)) return;
  const q = els.qualitySelect.value !== '-1' ? (els.qualitySelect.selectedOptions[0]?.textContent?.match(/(\d+)p/)?.[1] || '720') : getSettings().defaultQuality || '720';
  try {
    await apiFetch('/api/v2/downloads', {
      method: 'POST',
      body: JSON.stringify({
        animeId: state.currentAnime.id, animeTitle: state.currentAnime.title, poster: state.currentAnime.poster,
        episodeId: state.currentEpisode.id, episodeNumber: state.currentEpisode.episodeNumber,
        episodeTitle: state.currentEpisode.title, audioType: state.audioType,
        embedUrl: state.currentServer.iframe, quality: q === 'auto' ? '1080' : q,
      }),
    });
    toast(`Downloading EP ${state.currentEpisode.episodeNumber}`);
    loadDownloads();
  } catch (err) {
    toast(err.message);
  }
});

els.epViewGridBtn.addEventListener('click', () => { state.epViewMode = 'grid'; renderEpisodes(); });
els.epViewListBtn.addEventListener('click', () => { state.epViewMode = 'list'; renderEpisodes(); });
els.epJumpInput.addEventListener('input', renderEpisodes);
els.epJumpForm.addEventListener('submit', e => {
  e.preventDefault();
  const n = Number(els.epJumpInput.value.trim());
  if (!Number.isFinite(n) || n <= 0) return;
  const ep = state.episodes.find(x => x.episodeNumber === n);
  if (ep) {
    els.epJumpInput.value = '';
    selectEpisode(ep);
  } else {
    toast(`Episode ${n} not found`);
  }
});

els.charsPrevBtn.addEventListener('click', () => state.currentAnime && loadCharacters(state.currentAnime.id, Math.max(1, state.charsPage - 1)));
els.charsNextBtn.addEventListener('click', () => state.currentAnime && loadCharacters(state.currentAnime.id, state.charsPage + 1));

els.libraryTabs.addEventListener('click', e => {
  const b = e.target.closest('.u-tab');
  if (!b) return;
  state.libraryTab = b.dataset.lib;
  renderLibrary();
  recordRoute('replace');
});
els.clearHistoryBtn.addEventListener('click', async () => {
  const p = activeProfile();
  if (!p) return;
  await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/history`, { method: 'DELETE' });
  p.history = [];
  renderLibrary();
  toast('History cleared');
});

els.profileEditForm.addEventListener('submit', async e => {
  e.preventDefault();
  const p = activeProfile();
  if (!p) return;
  try {
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: els.profNameInput.value.trim(),
        handle: els.profHandleInput.value.trim(),
        titleTag: els.profTitleTagInput.value.trim(),
        favoriteGenre: els.profGenreInput.value,
        location: els.profLocationInput.value.trim(),
        accentStyle: els.profAccentInput.value,
        bio: els.profBioInput.value.trim(),
        quote: els.profQuoteInput.value.trim(),
        bannerUrl: state.draftBannerUrl,
        avatarBadge: state.draftAvatarBadge,
        profileBadges: state.draftProfileBadges,
      }),
    });
    const idx = state.profiles.findIndex(x => x.id === p.id);
    if (idx >= 0) state.profiles[idx] = res.data;
    renderHeaderProfile();
    renderProfileView();
    els.profileSaveNote.hidden = false;
    setTimeout(() => { els.profileSaveNote.hidden = true; }, 1600);
    toast('Profile saved');
  } catch (err) {
    toast(err.message);
  }
});

els.newProfileBtn.addEventListener('click', () => {
  sessionStorage.removeItem(SESSION_KEY);
  showWelcomeGate(true);
  setTimeout(() => els.welcomeNameInput.focus(), 80);
});

els.deleteProfileBtn.addEventListener('click', async () => {
  const p = activeProfile();
  if (!p || state.profiles.length <= 1) return;
  const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
  state.activeProfileId = res.data.activeProfileId;
  state.profiles = res.data.profiles;
  applySettings();
  renderProfileView();
  toast('Deleted');
});

els.exportProfileBtn.addEventListener('click', () => {
  const p = activeProfile();
  if (p) window.location.href = `/api/v2/profiles/${encodeURIComponent(p.id)}/export`;
});
els.importProfileInput.addEventListener('change', async () => {
  const file = els.importProfileInput.files?.[0];
  const p = activeProfile();
  if (!file || !p) return;
  try {
    const parsed = JSON.parse(await file.text());
    const res = await apiFetch(`/api/v2/profiles/${encodeURIComponent(p.id)}/import`, { method: 'POST', body: JSON.stringify(parsed) });
    const idx = state.profiles.findIndex(x => x.id === p.id);
    if (idx >= 0) state.profiles[idx] = res.data;
    applySettings();
    renderProfileView();
    toast('Imported');
  } catch (err) {
    toast(err.message);
  } finally {
    els.importProfileInput.value = '';
  }
});

[
  ['setTheme', 'theme', v => v],
  ['setPosterMode', 'posterMode', v => v],
  ['setDefaultAudio', 'defaultAudio', v => v],
  ['setDefaultQuality', 'defaultQuality', v => v],
  ['setAutoPlayNext', 'autoPlayNext', Boolean],
  ['setAutoSkipIntro', 'autoSkipIntro', Boolean],
  ['setDensity', 'density', v => v],
  ['setSubtitleSize', 'subtitleSize', v => v],
  ['setDefaultSpeed', 'defaultSpeed', v => Number(v) || 1],
  ['setSubtitleBg', 'subtitleBg', v => v],
  ['setSubtitlesOn', 'subtitlesOn', Boolean],
  ['setAutoSkipOutro', 'autoSkipOutro', Boolean],
  ['setFilmGrain', 'filmGrain', Boolean],
  ['setSandboxIframe', 'sandboxIframe', Boolean],
  ['setShowSchedule', 'showSchedule', Boolean],
  ['setShowNews', 'showNews', Boolean],
  ['setShowTraceDock', 'showTraceDock', Boolean],
].forEach(([id, key, parse]) => {
  const node = $(id);
  node.addEventListener('change', () => {
    persistSettingsPatch({ [key]: parse(node.type === 'checkbox' ? node.checked : node.value) });
  });
});

els.resetSettingsBtn.addEventListener('click', () => {
  persistSettingsPatch({ ...DEFAULT_SETTINGS });
  renderProfileView();
  toast('Reset to defaults');
});

els.modalCloseBtn.addEventListener('click', closeModal);
els.modalBackdrop.addEventListener('click', e => { if (e.target === els.modalBackdrop) closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (els.searchOverlay && !els.searchOverlay.hidden) { closeSearchOverlay(); return; }
    if (!els.modalBackdrop.hidden) closeModal();
    return;
  }
  const tag = (e.target?.tagName || '').toLowerCase();
  if (e.key === '/' && tag !== 'input' && tag !== 'textarea' && tag !== 'select' && els.welcomeGate.hidden && els.modalBackdrop.hidden) {
    e.preventDefault();
    openSearchOverlay();
  }
});

els.traceToggle.addEventListener('click', () => {
  const open = els.traceBody.hidden;
  els.traceDock.classList.toggle('is-open', open);
  els.traceBody.hidden = !open;
  els.traceToggle.setAttribute('aria-expanded', String(open));
});
els.copyTraceJsonBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(els.traceJson.textContent);
  toast('Copied');
});

document.addEventListener('keydown', e => {
  if (els.watchView.hidden || state.currentMode !== 'hls' || !els.modalBackdrop.hidden || !els.welcomeGate.hidden) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.metaKey || e.ctrlKey || e.altKey) return;
  const video = els.playerFrameWrap.querySelector('video');
  if (!video) return;
  const seekBy = d => {
    e.preventDefault();
    video.currentTime = Math.max(0, Math.min(video.duration || Infinity, video.currentTime + d));
    showSeekHud(`${d > 0 ? '+' : '−'}${Math.abs(d)}s`);
  };
  if (e.key === 'ArrowRight') seekBy(e.shiftKey ? 30 : 5);
  else if (e.key === 'ArrowLeft') seekBy(e.shiftKey ? -30 : -5);
  else if (e.key === 'l' || e.key === 'L') seekBy(10);
  else if (e.key === 'j' || e.key === 'J') seekBy(-10);
  else if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
    e.preventDefault();
    if (video.paused) { video.play().catch(() => {}); showSeekHud('Play'); }
    else { video.pause(); showSeekHud('Pause'); }
  } else if (e.key === 's' || e.key === 'S') {
    const sb = els.playerFrameWrap.querySelector('.skip-btn');
    if (sb && !sb.hidden) { e.preventDefault(); sb.click(); showSeekHud('Skipped'); }
  } else if (e.key === 'm' || e.key === 'M') {
    video.muted = !video.muted;
    persistSettingsPatch({ playerMuted: video.muted });
    showSeekHud(video.muted ? 'Muted' : 'Unmuted');
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else els.playerFrameWrap.requestFullscreen?.().catch(() => {});
  }
});

// Guarantee exact video position survives refresh / tab switch / close
window.addEventListener('pagehide', () => {
  if (state.playerInstance?.video) beaconProgress(state.playerInstance.video);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.playerInstance?.video) {
    beaconProgress(state.playerInstance.video);
  }
});

/* ---------- Boot ---------- */
async function boot() {
  document.body.dataset.view = 'discover';
  setupMobileBackSwipe();
  await Promise.all([loadBadges(), loadAvatars(), loadProfiles()]);
  const initialHash = location.hash || sessionStorage.getItem(ROUTE_HASH_KEY) || '';
  if (!sessionStorage.getItem(SESSION_KEY)) {
    if (initialHash && initialHash !== '#/discover' && initialHash !== '#') {
      state.pendingInitialHash = initialHash;
    }
    showWelcomeGate(false);
  } else if (initialHash && initialHash !== '#/discover' && initialHash !== '#') {
    await applyRouteHash(initialHash, { replace: true });
    recordRoute('replace');
  } else {
    recordRoute('replace');
  }
  loadHome().then(() => {
    if (!els.welcomeGate.hidden) buildWelcomeMarquee();
  });
  loadJwHomeShelf();
  loadMoviesInitial();
  loadSchedule();
  loadNews(1);
  loadDownloads();
}
boot();
