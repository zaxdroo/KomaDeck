import { spawn, ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { serve } from '@hono/node-server';
import { Hono, Context } from 'hono';
import { cors } from 'hono/cors';
import config from '../hianime-api/src/config';
import { animeNumId } from '../hianime-api/src/fetch';
import {
  extractEpisodes,
  extractEpisodesFromHtml,
  EpisodeJson,
} from '../hianime-api/src/extractor/eps';
import { extractServersFromHtml, ServerType } from '../hianime-api/src/extractor/servers';
import hiAnimeRoutes from '../hianime-api/src/routes';
import { AppError, validationError } from '../hianime-api/src/utils/errors';
import { fail, success } from '../hianime-api/src/utils/response';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
const BADGES_DIR = join(PUBLIC_DIR, 'assets', 'badges');
const DATA_DIR = join(__dirname, 'data');
const AVATARS_META_PATH = join(DATA_DIR, 'avatars.json');
const DOWNLOADS_DIR = join(__dirname, 'downloads');
const STORE_PATH = join(DATA_DIR, 'store.json');
const DOWNLOADS_META_PATH = join(DATA_DIR, 'downloads.json');
const HLS_JS_PATH = join(__dirname, 'node_modules', 'hls.js', 'dist', 'hls.min.js');
const PORT = Number(process.env.PORT) || 3000;
const UA = config.headers['User-Agent'];
const TOKEN_RE = /window\.AJAX_TOKEN\s*=\s*"([^"]+)"/;
const TOKEN_TTL_MS = 8 * 60 * 1000;

const ALLOWED_STREAM_HOSTS = [
  'novuscloud.buzz',
  'vixsrc.to',
  'vix-content.net',
  'sub.vdrk.site',
  'cache.vdrk.site',
];
const ALLOWED_IMAGE_HOSTS = [
  'zanix.tr',
  's4.zanix.tr',
  'animenewsnetwork.com',
  'www.animenewsnetwork.com',
  'cdn.animenewsnetwork.com',
  'images.justwatch.com',
  'static.tvmaze.com',
  'thumb.wikimedia.org',
  'upload.wikimedia.org',
  'images.metahub.space',
  'img.youtube.com',
];
const JW_PYTHON_BIN = existsSync(join(__dirname, '.venv', 'Scripts', 'python.exe'))
  ? join(__dirname, '.venv', 'Scripts', 'python.exe')
  : 'py';
const JW_BRIDGE_SCRIPT = join(__dirname, 'justwatch_bridge.py');
const WATCHLIST_STATUSES = ['watching', 'plan', 'completed', 'on_hold', 'dropped', 'none'] as const;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.vtt': 'text/vtt; charset=utf-8',
  '.mp4': 'video/mp4',
};

await mkdir(DATA_DIR, { recursive: true });
await mkdir(DOWNLOADS_DIR, { recursive: true });
await mkdir(BADGES_DIR, { recursive: true });

/* ---------- Types ---------- */
interface ProfileSettings {
  theme: 'obsidian' | 'paper' | 'graphite';
  posterMode: 'color' | 'hover-color' | 'mono';
  density: 'comfortable' | 'compact';
  filmGrain: boolean;
  defaultAudio: 'sub' | 'dub';
  defaultQuality: 'auto' | '720' | '1080' | '2160';
  defaultSpeed: number;
  autoPlayNext: boolean;
  autoSkipIntro: boolean;
  autoSkipOutro: boolean;
  subtitlesOn: boolean;
  preferredSubLabel: string;
  subtitleSize: 'sm' | 'md' | 'lg';
  subtitleBg: 'none' | 'subtle' | 'solid';
  playerVolume: number;
  playerMuted: boolean;
  sandboxIframe: boolean;
  showContinue: boolean;
  showFavorites: boolean;
  showSchedule: boolean;
  showNews: boolean;
  showTraceDock: boolean;
}

interface ShowStub {
  id: string;
  title: string;
  poster: string | null;
  type?: string | null;
  episodes?: { sub?: number | null; dub?: number | null; eps?: number | null };
  addedAt: number;
}

interface WatchlistEntry extends ShowStub {
  status: 'watching' | 'plan' | 'completed' | 'on_hold' | 'dropped';
  rating: number | null;
  note: string;
  updatedAt: number;
}

interface ProgressEntry {
  animeId: string;
  title: string;
  poster: string | null;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string | null;
  audioType: 'sub' | 'dub';
  currentTime: number;
  duration: number;
  completed: boolean;
  updatedAt: number;
}

interface HistoryEntry {
  animeId: string;
  title: string;
  poster: string | null;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string | null;
  audioType: 'sub' | 'dub';
  watchedAt: number;
}

interface FollowEntry {
  id: string;
  type: 'character' | 'people';
  name: string;
  japanese?: string | null;
  imageUrl?: string | null;
  role?: string | null;
  animeTitle?: string | null;
  followedAt: number;
}

interface UserProfile {
  id: string;
  name: string;
  handle: string;
  bio: string;
  titleTag: string;
  favoriteGenre: string;
  location: string;
  quote: string;
  bannerUrl: string | null;
  avatarBadge: string | null;
  profileBadges: string[];
  accentStyle: 'solid' | 'outline' | 'double';
  createdAt: number;
  favorites: ShowStub[];
  following: FollowEntry[];
  watchlist: Record<string, WatchlistEntry>;
  progress: Record<string, ProgressEntry>;
  history: HistoryEntry[];
  settings: ProfileSettings;
}

interface AppStore {
  activeProfileId: string;
  profiles: UserProfile[];
}

interface DownloadJob {
  id: string;
  animeId: string;
  animeTitle: string;
  poster: string | null;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string | null;
  audioType: 'sub' | 'dub';
  quality: string;
  status: 'queued' | 'downloading' | 'completed' | 'failed' | 'canceled';
  progress: number;
  downloadedBytes: number;
  durationSec: number;
  speed: string;
  fileName: string | null;
  subFileName: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

const DEFAULT_SETTINGS: ProfileSettings = {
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

function makeDefaultProfile(): UserProfile {
  return {
    id: 'default',
    name: 'Guest Viewer',
    handle: '@guest',
    bio: 'Late-night screenings, archived locally.',
    titleTag: 'Viewer',
    favoriteGenre: '',
    location: '',
    quote: '',
    bannerUrl: null,
    avatarBadge: 'avatars/luffy.jpg',
    profileBadges: ['badge-cat.png', 'badge-crescent.png'],
    accentStyle: 'solid',
    createdAt: Date.now(),
    favorites: [],
    following: [],
    watchlist: {},
    progress: {},
    history: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

let store: AppStore = { activeProfileId: 'default', profiles: [makeDefaultProfile()] };
let downloads: DownloadJob[] = [];
const activeProcs = new Map<string, ChildProcess>();

const fileWriteQueues = new Map<string, Promise<void>>();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const prev = fileWriteQueues.get(path) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const payload = JSON.stringify(data, null, 2);
      const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tmp, payload, 'utf8');
      try {
        for (let attempt = 0; attempt < 6; attempt++) {
          try {
            await rename(tmp, path);
            return;
          } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 5) {
              await sleep(25 * (attempt + 1));
              continue;
            }
            throw err;
          }
        }
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
    });
  fileWriteQueues.set(path, next);
  return next;
}

async function loadPersistentState(): Promise<void> {
  try {
    const raw = await readFile(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppStore>;
    if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
      store = {
        activeProfileId: parsed.activeProfileId || parsed.profiles[0].id,
        profiles: parsed.profiles.map(p => ({
          ...makeDefaultProfile(),
          ...p,
          settings: { ...DEFAULT_SETTINGS, ...(p.settings || {}) },
          favorites: Array.isArray(p.favorites) ? p.favorites : [],
          following: Array.isArray(p.following) ? p.following : [],
          watchlist: p.watchlist && typeof p.watchlist === 'object' ? p.watchlist : {},
          progress: p.progress && typeof p.progress === 'object' ? p.progress : {},
          history: Array.isArray(p.history) ? p.history : [],
          profileBadges: Array.isArray(p.profileBadges) ? p.profileBadges : [],
        })),
      };
    } else {
      await writeJsonAtomic(STORE_PATH, store);
    }
  } catch {
    await writeJsonAtomic(STORE_PATH, store);
  }

  try {
    const rawDl = await readFile(DOWNLOADS_META_PATH, 'utf8');
    const parsed = JSON.parse(rawDl);
    if (Array.isArray(parsed)) {
      downloads = parsed.map((d: DownloadJob) =>
        d.status === 'downloading' || d.status === 'queued'
          ? { ...d, status: 'failed', error: 'Server restarted before completion.' }
          : d
      );
    }
  } catch {
    downloads = [];
  }
}

await loadPersistentState();

async function saveStore(): Promise<void> {
  await writeJsonAtomic(STORE_PATH, store);
}

async function saveDownloads(): Promise<void> {
  await writeJsonAtomic(DOWNLOADS_META_PATH, downloads);
}

/* ---------- Utilities ---------- */
function isAllowedHost(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowlist.some(allowed => host === allowed || host.endsWith(`.${allowed}`));
}

function parseAllowedUrl(raw: string, allowlist: string[]): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!isAllowedHost(parsed.hostname, allowlist)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeFileBase(text: string): string {
  return text
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'episode';
}

/* ---------- Singleflight & Compression Helpers ---------- */
const inflightMap = new Map<string, Promise<unknown>>();

function singleflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightMap.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inflightMap.delete(key);
  });
  inflightMap.set(key, p);
  return p;
}

function maybeCompressedResponse(
  c: Context,
  body: string | Buffer,
  status: number,
  headers: Record<string, string>
): Response {
  const acceptEnc = (c.req.header('accept-encoding') || '').toLowerCase();
  const raw = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  if (acceptEnc.includes('gzip') && raw.byteLength >= 1536) {
    const gz = gzipSync(raw, { level: 6 });
    return new Response(new Uint8Array(gz), {
      status,
      headers: {
        ...headers,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gz.byteLength),
        Vary: 'Accept-Encoding',
      },
    });
  }
  return new Response(new Uint8Array(raw), {
    status,
    headers: {
      ...headers,
      'Content-Length': String(raw.byteLength),
    },
  });
}

/* ---------- Cached session token for zanix.tr AJAX ---------- */
let cachedSession: { token: string; cookie: string; expiresAt: number } | null = null;

async function getSession(forceRefresh = false): Promise<{ token: string; cookie: string }> {
  if (!forceRefresh && cachedSession && cachedSession.expiresAt > Date.now()) {
    return { token: cachedSession.token, cookie: cachedSession.cookie };
  }
  return singleflight(forceRefresh ? 'session:force' : 'session', async () => {
    if (!forceRefresh && cachedSession && cachedSession.expiresAt > Date.now()) {
      return { token: cachedSession.token, cookie: cachedSession.cookie };
    }
    const res = await fetch(`${config.baseurl}/home`, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Referer: `${config.baseurl}/home`,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`Session bootstrap failed: HTTP ${res.status}`);
    const html = await res.text();
    const token = html.match(TOKEN_RE)?.[1];
    if (!token) throw new Error('Session bootstrap failed: no page token found');
    const rawCookies =
      typeof (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (res.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
        : [];
    const cookie = rawCookies.map(c => c.split(';')[0].trim()).join('; ');
    cachedSession = { token, cookie, expiresAt: Date.now() + TOKEN_TTL_MS };
    return { token, cookie };
  });
}

async function cachedSiteAjax<T>(ajaxPath: string): Promise<T> {
  return singleflight(`ajax:${ajaxPath}`, async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await getSession(attempt > 0);
      const res = await fetch(`${config.baseurl}${ajaxPath}`, {
        headers: {
          'User-Agent': UA,
          Accept: 'application/json',
          Referer: `${config.baseurl}/home`,
          'X-Requested-With': 'XMLHttpRequest',
          'X-Page-Token': session.token,
          ...(session.cookie ? { Cookie: session.cookie } : {}),
        },
        signal: AbortSignal.timeout(12000),
      });
      if ((res.status === 401 || res.status === 403) && attempt === 0) {
        cachedSession = null;
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      return (await res.json()) as T;
    }
    throw new Error('AJAX session retry exhausted');
  });
}

/* ---------- Shared Episode Servers Cache (1 upstream call for SUB + DUB) ---------- */
const rawServersCache = new Map<string, { html: string; expiresAt: number }>();

async function getRawServersHtml(episodeId: string): Promise<string> {
  const hit = rawServersCache.get(episodeId);
  if (hit && hit.expiresAt > Date.now()) return hit.html;
  return singleflight(`srv-html:${episodeId}`, async () => {
    const again = rawServersCache.get(episodeId);
    if (again && again.expiresAt > Date.now()) return again.html;
    const payload = await cachedSiteAjax<{
      status?: number;
      success?: boolean;
      result?: string;
    }>(`/ajax/server?ep=${encodeURIComponent(episodeId)}`);
    if (payload?.status !== undefined && payload.status !== 200) {
      throw new validationError('make sure the episodeId is correct');
    }
    if (payload?.success === false) {
      throw new validationError('make sure the episodeId is correct');
    }
    const html = typeof payload?.result === 'string' ? payload.result : '';
    if (rawServersCache.size > 500) {
      const oldest = rawServersCache.keys().next().value;
      if (oldest) rawServersCache.delete(oldest);
    }
    rawServersCache.set(episodeId, { html, expiresAt: Date.now() + 6 * 60 * 1000 });
    return html;
  });
}

async function getEpisodeServers(episodeId: string, type: ServerType) {
  const html = await getRawServersHtml(episodeId);
  if (!html) return { episodeId, type, servers: [] };
  return extractServersFromHtml(html, episodeId, type);
}

/* ---------- In-memory SWR response cache ---------- */
interface CachedResponse {
  body: string;
  status: number;
  freshUntil: number;
  staleUntil: number;
}
const responseCache = new Map<string, CachedResponse>();

function cacheTtlForPath(path: string): number {
  if (
    path === '/api/v2/random' ||
    path.startsWith('/api/v2/profiles') ||
    path.startsWith('/api/v2/downloads') ||
    path.startsWith('/api/v2/hls-mem/') ||
    path.startsWith('/api/v2/play/') ||
    path.startsWith('/api/v2/cinema/') ||
    path === '/api/v2/badges' ||
    path === '/api/v2/avatars'
  ) {
    return 0;
  }
  if (path === '/api/v2/extract') return 12 * 60 * 1000;
  if (path === '/api/v2/home') return 3 * 60 * 1000;
  if (
    path.startsWith('/api/v2/anime/') ||
    path === '/api/v2/genres' ||
    path === '/api/v2/filter/options' ||
    path.startsWith('/api/v2/characters/') ||
    path.startsWith('/api/v2/character/')
  ) {
    return 10 * 60 * 1000;
  }
  if (path.startsWith('/api/v2/jw/providers')) return 60 * 60 * 1000;
  if (path.startsWith('/api/v2/jw/details/') || path.startsWith('/api/v2/jw/episodes/')) {
    return 15 * 60 * 1000;
  }
  if (path.startsWith('/api/v2/jw/')) return 5 * 60 * 1000;
  if (path.startsWith('/api/v2/episodes/') || path.startsWith('/api/v2/servers/')) {
    return 6 * 60 * 1000;
  }
  if (path.startsWith('/api/v2/')) return 2 * 60 * 1000;
  return 0;
}

/* ---------- Persistent JustWatch Python Micro-Bridge ---------- */
let jwProc: ChildProcess | null = null;
let jwPort: number | null = null;
let jwStarting: Promise<number> | null = null;

function ensureJustWatchBridge(): Promise<number> {
  if (jwProc && jwPort && !jwProc.killed) return Promise.resolve(jwPort);
  if (jwStarting) return jwStarting;

  jwStarting = new Promise<number>((resolve, reject) => {
    const proc = spawn(JW_PYTHON_BIN, [JW_BRIDGE_SCRIPT], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    jwProc = proc;
    let settled = false;
    let outBuf = '';
    let errBuf = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        jwStarting = null;
        try { proc.kill(); } catch { /* ignore */ }
        reject(new Error(`JustWatch bridge startup timeout: ${errBuf}`));
      }
    }, 10000);

    proc.stdout?.on('data', chunk => {
      outBuf += String(chunk);
      const nl = outBuf.indexOf('\n');
      if (nl !== -1 && !settled) {
        const line = outBuf.slice(0, nl).trim();
        try {
          const parsed = JSON.parse(line) as { port?: number };
          if (typeof parsed.port === 'number' && parsed.port > 0) {
            settled = true;
            clearTimeout(timer);
            jwPort = parsed.port;
            jwStarting = null;
            resolve(parsed.port);
          }
        } catch {
          /* ignore non-json noise */
        }
      }
    });

    proc.stderr?.on('data', chunk => {
      errBuf += String(chunk);
      if (errBuf.length > 1000) errBuf = errBuf.slice(-1000);
    });

    proc.on('error', err => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        jwStarting = null;
        reject(err);
      }
    });

    proc.on('exit', () => {
      if (jwProc === proc) {
        jwProc = null;
        jwPort = null;
      }
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        jwStarting = null;
        reject(new Error(`JustWatch bridge exited early: ${errBuf}`));
      }
    });
  });

  return jwStarting;
}

function stopJustWatchBridge() {
  if (jwProc && !jwProc.killed) {
    try { jwProc.kill(); } catch { /* ignore */ }
  }
  jwProc = null;
  jwPort = null;
}

process.on('exit', stopJustWatchBridge);
process.on('SIGINT', () => { stopJustWatchBridge(); process.exit(0); });
process.on('SIGTERM', () => { stopJustWatchBridge(); process.exit(0); });

async function callJustWatch<T>(pathAndQuery: string): Promise<T> {
  const port = await ensureJustWatchBridge();
  const res = await fetch(`http://127.0.0.1:${port}${pathAndQuery}`, {
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok || (json as { error?: string })?.error) {
    throw new Error((json as { error?: string })?.error || `JustWatch HTTP ${res.status}`);
  }
  return json;
}

/* ---------- In-memory LRU caches for Images, Subtitles, Extracts & HLS Playlists ---------- */
interface ImgCacheEntry {
  buf: Buffer;
  contentType: string;
  expiresAt: number;
}
const imgCache = new Map<string, ImgCacheEntry>();
let imgCacheBytes = 0;
const MAX_IMG_CACHE_BYTES = 48 * 1024 * 1024;
const MAX_IMG_CACHE_ENTRIES = 300;

function putImgCache(key: string, buf: Buffer, contentType: string) {
  if (buf.byteLength > 4 * 1024 * 1024) return;
  const prev = imgCache.get(key);
  if (prev) {
    imgCacheBytes -= prev.buf.byteLength;
    imgCache.delete(key);
  }
  while (imgCache.size >= MAX_IMG_CACHE_ENTRIES || imgCacheBytes + buf.byteLength > MAX_IMG_CACHE_BYTES) {
    const oldestKey = imgCache.keys().next().value;
    if (!oldestKey) break;
    const old = imgCache.get(oldestKey);
    if (old) imgCacheBytes -= old.buf.byteLength;
    imgCache.delete(oldestKey);
  }
  imgCache.set(key, { buf, contentType, expiresAt: Date.now() + 60 * 60 * 1000 });
  imgCacheBytes += buf.byteLength;
}

const subCache = new Map<string, { vtt: string; expiresAt: number }>();
const extractCache = new Map<string, { data: Awaited<ReturnType<typeof extractNovusStreamRaw>>; expiresAt: number }>();
const hlsUrlIndex = new Map<string, { rawUrl: string; refUrl: string; isMaster: boolean; expiresAt: number }>();
const hlsMemCache = new Map<
  string,
  {
    text: string;
    segs?: { url: string; start: number; duration: number }[];
    parsedMaster?: { audioUrl: string | null; variants: { height: number; bandwidth: number; url: string }[] };
    expiresAt: number;
  }
>();
const warmedSegUrls = new Map<string, number>();

function hlsKeyFor(url: string): string {
  return createHash('sha1').update(url).digest('base64url').slice(0, 16);
}

function registerHlsUrl(rawUrl: string, refUrl: string, isMaster = false): string {
  const key = hlsKeyFor(rawUrl);
  if (hlsUrlIndex.size > 1500) {
    const oldest = hlsUrlIndex.keys().next().value;
    if (oldest) hlsUrlIndex.delete(oldest);
  }
  hlsUrlIndex.set(key, { rawUrl, refUrl, isMaster, expiresAt: Date.now() + 20 * 60 * 1000 });
  return key;
}

function warmCdnSegment(segUrl: string, refUrl: string): void {
  const now = Date.now();
  const prev = warmedSegUrls.get(segUrl);
  if (prev && prev > now) return;
  if (warmedSegUrls.size > 600) {
    const oldest = warmedSegUrls.keys().next().value;
    if (oldest) warmedSegUrls.delete(oldest);
  }
  warmedSegUrls.set(segUrl, now + 20 * 60 * 1000);
  void fetch(segUrl, {
    headers: { 'User-Agent': UA, Referer: refUrl },
    signal: AbortSignal.timeout(12000),
  })
    .then(r => r.arrayBuffer())
    .catch(() => {
      warmedSegUrls.delete(segUrl);
    });
}

function absolutizeChildPlaylist(content: string, baseUrl: string) {
  const lines = content.split(/\r?\n/);
  const segs: { url: string; start: number; duration: number }[] = [];
  let cursor = 0;
  let pendingDur = 0;
  const rewritten = lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#EXTINF:')) {
      pendingDur = parseFloat(trimmed.slice('#EXTINF:'.length)) || 0;
      return line;
    }
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${new URL(uri, baseUrl).href}"`);
    }
    const abs = new URL(trimmed, baseUrl).href;
    segs.push({ url: abs, start: cursor, duration: pendingDur });
    cursor += pendingDur;
    pendingDur = 0;
    return abs;
  });
  return { text: rewritten.join('\n'), segs };
}

async function fetchChildPlaylistCached(rawUrl: string, refUrl: string) {
  const key = registerHlsUrl(rawUrl, refUrl, false);
  const hit = hlsMemCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return { key, ...hit };
  return singleflight(`hls-child:${key}`, async () => {
    const again = hlsMemCache.get(key);
    if (again && again.expiresAt > Date.now()) return { key, ...again };
    const res = await fetch(rawUrl, {
      headers: { 'User-Agent': UA, Referer: refUrl },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`Child playlist HTTP ${res.status}`);
    const raw = await res.text();
    const { text, segs } = absolutizeChildPlaylist(raw, res.url || rawUrl);
    if (hlsMemCache.size > 600) {
      const oldest = hlsMemCache.keys().next().value;
      if (oldest) hlsMemCache.delete(oldest);
    }
    const entry = { text, segs, expiresAt: Date.now() + 12 * 60 * 1000 };
    hlsMemCache.set(key, entry);
    return { key, ...entry };
  });
}

function pickSegsForTimes(segs: { url: string; start: number; duration: number }[] | undefined, times: number[]): string[] {
  if (!segs || !segs.length) return [];
  const chosen: string[] = [];
  for (const t of times) {
    let idx = segs.findIndex(s => t >= s.start && t < s.start + Math.max(0.1, s.duration));
    if (idx < 0) idx = t <= 0 ? 0 : Math.min(segs.length - 1, 0);
    for (const offset of [0, 1]) {
      const u = segs[idx + offset]?.url;
      if (u && !chosen.includes(u)) chosen.push(u);
    }
  }
  return chosen;
}

async function prepareFastHls(
  extracted: Awaited<ReturnType<typeof extractNovusStreamRaw>>,
  preferredQuality = '720',
  resumeSec = 0,
  warmSegments = false
): Promise<string | null> {
  try {
    const masterKey = registerHlsUrl(extracted.directHlsUrl, extracted.embedHref, true);
    let entry = hlsMemCache.get(masterKey);

    if (!entry || entry.expiresAt <= Date.now() || !entry.parsedMaster) {
      entry = await singleflight(`hls-master:${masterKey}`, async () => {
        const again = hlsMemCache.get(masterKey);
        if (again && again.expiresAt > Date.now() && again.parsedMaster) return again;
        const res = await fetch(extracted.directHlsUrl, {
          headers: { 'User-Agent': UA, Referer: extracted.embedHref },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error(`Master playlist HTTP ${res.status}`);
        const raw = await res.text();
        const baseUrl = res.url || extracted.directHlsUrl;
        const parsed = parseMasterVariants(raw, baseUrl);

        const rewrittenMaster = raw
          .split(/\r?\n/)
          .map(line => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/g, (_, uri) => {
                const abs = new URL(uri, baseUrl).href;
                const k = registerHlsUrl(abs, extracted.embedHref, false);
                return `URI="/api/v2/hls-mem/${k}.m3u8"`;
              });
            }
            const abs = new URL(trimmed, baseUrl).href;
            const k = registerHlsUrl(abs, extracted.embedHref, false);
            return `/api/v2/hls-mem/${k}.m3u8`;
          })
          .join('\n');

        if (hlsMemCache.size > 600) {
          const oldest = hlsMemCache.keys().next().value;
          if (oldest) hlsMemCache.delete(oldest);
        }
        const built = {
          text: rewrittenMaster,
          parsedMaster: parsed,
          expiresAt: Date.now() + 12 * 60 * 1000,
        };
        hlsMemCache.set(masterKey, built);
        return built;
      });
    }

    const { audioUrl, variants } = entry.parsedMaster!;

    // Pick target video variant matching user's defaultQuality
    let targetVideoUrl: string | null = null;
    if (variants.length > 0) {
      if (preferredQuality !== 'auto' && variants.some(v => v.height > 0)) {
        const cap = Number(preferredQuality) || 720;
        const under = [...variants].reverse().find(v => v.height > 0 && v.height <= cap);
        targetVideoUrl = (under || variants[0]).url;
      } else {
        targetVideoUrl = variants[variants.length - 1].url;
      }
    }

    // Pre-fetch selected video & audio child playlists IN PARALLEL into RAM (singleflight!)
    // Non-blocking on active play so the browser mounts <video>, worker & master.m3u8 in parallel!
    const childWork = (async () => {
      const childJobs: Promise<{ key: string; text: string; segs?: { url: string; start: number; duration: number }[] } | null>[] = [];
      if (targetVideoUrl) childJobs.push(fetchChildPlaylistCached(targetVideoUrl, extracted.embedHref).catch(() => null));
      if (audioUrl) childJobs.push(fetchChildPlaylistCached(audioUrl, extracted.embedHref).catch(() => null));
      const childResults = await Promise.all(childJobs);

      // Non-blocking Cloudflare CDN edge warm-up for immediate playback & intro skip!
      if (warmSegments) {
        const targetTimes = [Math.max(0, resumeSec)];
        if (extracted.intro && extracted.intro.end > extracted.intro.start && resumeSec < extracted.intro.end) {
          targetTimes.push(extracted.intro.end);
        }
        for (const ch of childResults) {
          if (!ch?.segs) continue;
          const urls = pickSegsForTimes(ch.segs, targetTimes).slice(0, 3);
          for (const u of urls) warmCdnSegment(u, extracted.embedHref);
        }
      }
    })();
    void childWork;

    // Also pre-warm default subtitle track into subCache in the background
    const defCap = extracted.rawCaptions?.find(c => c.default) || extracted.rawCaptions?.[0];
    if (defCap?.rawUrl) {
      const subKey = `${defCap.rawUrl}|${defCap.format}`;
      if (!subCache.has(subKey)) {
        void singleflight(`sub:${subKey}`, async () => {
          const r = await fetch(defCap.rawUrl, {
            headers: { 'User-Agent': UA, Referer: extracted.embedHref },
            signal: AbortSignal.timeout(12000),
          });
          if (!r.ok) return '';
          const raw = await r.text();
          let converted = raw;
          if (defCap.format === 'ass' || defCap.format === 'ssa' || raw.includes('[Events]')) converted = assToVtt(raw);
          else if (defCap.format === 'srt' || !raw.trimStart().startsWith('WEBVTT')) converted = srtToVtt(raw);
          subCache.set(subKey, { vtt: converted, expiresAt: Date.now() + 15 * 60 * 1000 });
          return converted;
        }).catch(() => {});
      }
    }

    return `/api/v2/hls-mem/${masterKey}.m3u8`;
  } catch {
    return null;
  }
}

/* ---------- ASS / SRT -> WebVTT ---------- */
function assTimeToVtt(raw: string): string {
  const m = raw.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) return '00:00:00.000';
  const hh = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const ss = m[3].padStart(2, '0');
  const frac = m[4].length === 2 ? `${m[4]}0` : m[4].padEnd(3, '0').slice(0, 3);
  return `${hh}:${mm}:${ss}.${frac}`;
}

function timeToSec(vttTime: string): number {
  const [h, m, rest] = vttTime.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(rest);
}

function assToVtt(assText: string): string {
  const lines = assText.split(/\r?\n/);
  let inEvents = false;
  let formatCols: string[] = [];
  const cues: { start: string; end: string; startSec: number; text: string }[] = [];

  for (const line of lines) {
    if (/^\s*\[Events\]\s*$/i.test(line)) {
      inEvents = true;
      continue;
    }
    if (inEvents && /^\s*\[.*\]\s*$/.test(line)) break;
    if (!inEvents) continue;

    if (line.startsWith('Format:')) {
      formatCols = line
        .slice('Format:'.length)
        .split(',')
        .map(s => s.trim().toLowerCase());
      continue;
    }
    if (!line.startsWith('Dialogue:')) continue;

    const colCount = formatCols.length || 10;
    const body = line.slice('Dialogue:'.length).trimStart();
    const parts: string[] = [];
    let cursor = 0;
    for (let i = 0; i < colCount - 1; i++) {
      const comma = body.indexOf(',', cursor);
      if (comma === -1) break;
      parts.push(body.slice(cursor, comma));
      cursor = comma + 1;
    }
    parts.push(body.slice(cursor));

    const startIdx = formatCols.indexOf('start');
    const endIdx = formatCols.indexOf('end');
    const textIdx = formatCols.indexOf('text');
    const rawStart = parts[startIdx >= 0 ? startIdx : 1];
    const rawEnd = parts[endIdx >= 0 ? endIdx : 2];
    const rawText = parts[textIdx >= 0 ? textIdx : colCount - 1];
    if (!rawStart || !rawEnd || !rawText) continue;
    if (/\\p[1-9]\d*/.test(rawText)) continue;

    const clean = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N|\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    if (!clean) continue;

    const start = assTimeToVtt(rawStart);
    const end = assTimeToVtt(rawEnd);
    cues.push({ start, end, startSec: timeToSec(start), text: clean });
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  const out = ['WEBVTT', ''];
  for (const cue of cues) {
    out.push(`${cue.start} --> ${cue.end}`, cue.text, '');
  }
  return out.join('\n');
}

function srtToVtt(srtText: string): string {
  return `WEBVTT\n\n${srtText.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
}

/* ---------- HLS Helpers ---------- */
function rewriteHlsPlaylist(content: string, baseUrl: string, refUrl: string): string {
  const proxyUri = (rawUri: string) => {
    const abs = new URL(rawUri, baseUrl).href;
    return `/proxy/hls?url=${encodeURIComponent(abs)}&ref=${encodeURIComponent(refUrl)}`;
  };
  return content
    .split(/\r?\n/)
    .map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${proxyUri(uri)}"`);
      }
      return proxyUri(trimmed);
    })
    .join('\n');
}

function preferEnglishInMasterHls(content: string): { text: string; hlsSubs: { label: string; lang: string; url: string }[] } {
  const lines = content.split(/\r?\n/);
  const hasEngAudio = lines.some(
    l => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') && /LANGUAGE="(eng|en)"|NAME="English"/i.test(l)
  );
  const hlsSubs: { label: string; lang: string; url: string }[] = [];
  const filtered: string[] = [];

  for (const rawLine of lines) {
    if (rawLine.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) {
      const subUrl = rawLine.match(/URI="([^"]+)"/)?.[1];
      const subName = rawLine.match(/NAME="([^"]+)"/)?.[1] || 'Subtitles';
      const subLang = rawLine.match(/LANGUAGE="([^"]+)"/)?.[1] || '';
      if (subUrl && !/forced/i.test(subName) && !subLang.startsWith('forced-')) {
        hlsSubs.push({ label: subName, lang: subLang, url: subUrl });
      }
      continue;
    }

    let line = rawLine;
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      line = line.replace(/,SUBTITLES="[^"]*"/g, '');
    } else if (hasEngAudio && line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) {
      const isEng = /LANGUAGE="(eng|en)"|NAME="English"/i.test(line);
      line = line
        .replace(/DEFAULT=(YES|NO)/g, `DEFAULT=${isEng ? 'YES' : 'NO'}`)
        .replace(/AUTOSELECT=(YES|NO)/g, `AUTOSELECT=${isEng ? 'YES' : 'NO'}`);
    }
    filtered.push(line);
  }

  return { text: filtered.join('\n'), hlsSubs };
}

/* ---------- Cinema Movie & TV Extractor (VixSrc + Sub.vdrk) ---------- */
const cinemaPlayCache = new Map<string, { data: CinemaPlaybackData; expiresAt: number }>();

interface CinemaPlaybackData {
  provider: string;
  isCinema: true;
  type: 'movie' | 'tv';
  tmdbId: string;
  s?: number;
  e?: number;
  hlsUrl: string;
  fastHlsUrl: string;
  captions: { url: string; label: string; format: string; default: boolean }[];
  servers: { serverName: string; mode: 'cinema'; cdnFlag: string }[];
  subtitlesCount: number;
}

const VIXSRC_BASE = 'https://vixsrc.to';

async function fetchVdrkSubtitles(
  type: 'movie' | 'tv',
  tmdbId: string,
  s?: number,
  e?: number
): Promise<{ url: string; label: string; format: string; default: boolean }[]> {
  const apiUrl =
    type === 'tv'
      ? `https://sub.vdrk.site/v2/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(String(s || 1))}/${encodeURIComponent(String(e || 1))}`
      : `https://sub.vdrk.site/v2/movie/${encodeURIComponent(tmdbId)}`;
  try {
    const r = await fetch(apiUrl, {
      headers: { 'User-Agent': UA, Referer: 'https://vidrock.net/' },
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return [];
    const arr = (await r.json()) as { label?: string; file?: string }[];
    if (!Array.isArray(arr)) return [];
    const mapped = arr
      .filter(x => x?.file && parseAllowedUrl(x.file, ALLOWED_STREAM_HOSTS))
      .map(x => {
        const label = String(x.label || 'Subtitles').trim();
        return {
          url: `/proxy/sub?url=${encodeURIComponent(x.file!)}&ref=${encodeURIComponent(apiUrl)}&fmt=vtt`,
          label,
          format: 'vtt',
          default: /^english\b/i.test(label),
        };
      });
    mapped.sort((a, b) => Number(b.default) - Number(a.default));
    return mapped;
  } catch {
    return [];
  }
}

async function resolveVixSrcHlsSub(playlistUrl: string, pageUrl: string): Promise<string | null> {
  try {
    const r = await fetch(playlistUrl, {
      headers: { 'User-Agent': UA, Referer: pageUrl },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return null;
    const text = await r.text();
    const vttLine = text.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
    if (!vttLine) return null;
    const abs = new URL(vttLine, playlistUrl).href;
    if (!parseAllowedUrl(abs, ALLOWED_STREAM_HOSTS)) return null;
    return `/proxy/sub?url=${encodeURIComponent(abs)}&ref=${encodeURIComponent(pageUrl)}&fmt=vtt`;
  } catch {
    return null;
  }
}

async function extractCinemaPlay(opts: {
  type: 'movie' | 'tv';
  tmdbId: string;
  s?: number;
  e?: number;
  prefQ: string;
  cdnFlag?: string;
}): Promise<CinemaPlaybackData> {
  const { type, tmdbId, s, e, prefQ } = opts;
  const apiUrl =
    type === 'tv'
      ? `${VIXSRC_BASE}/api/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(String(s || 1))}/${encodeURIComponent(String(e || 1))}`
      : `${VIXSRC_BASE}/api/movie/${encodeURIComponent(tmdbId)}`;

  const [vixStep1, vdrkSubs] = await Promise.all([
    fetch(apiUrl, {
      headers: { 'User-Agent': UA, Referer: `${VIXSRC_BASE}/`, Origin: VIXSRC_BASE },
      signal: AbortSignal.timeout(8000),
    }),
    fetchVdrkSubtitles(type, tmdbId, s, e),
  ]);

  if (!vixStep1.ok) throw new Error(`VixSrc lookup HTTP ${vixStep1.status}`);
  const j1 = (await vixStep1.json()) as { src?: string };
  if (!j1?.src) throw new Error('Stream not available on VixSrc for this title');

  const pageUrl = new URL(j1.src, VIXSRC_BASE).href;
  const vixPageRes = await fetch(pageUrl, {
    headers: { 'User-Agent': UA, Referer: `${VIXSRC_BASE}/` },
    signal: AbortSignal.timeout(8000),
  });
  if (!vixPageRes.ok) throw new Error(`VixSrc embed HTTP ${vixPageRes.status}`);
  const html = await vixPageRes.text();

  const token = html.match(/token["']\s*:\s*["']([^"']+)/)?.[1];
  const expires = html.match(/expires["']\s*:\s*["']([^"']+)/)?.[1];
  const playlist = html.match(/url\s*:\s*["'](https:\/\/vixsrc\.to\/playlist\/[^"']+)/)?.[1];
  const asn = html.match(/asn["']\s*:\s*["']([^"']*)/)?.[1] ?? '';
  const canFhd = /window\.canPlayFHD\s*=\s*true/i.test(html);

  if (!token || !expires || !playlist) throw new Error('VixSrc token unavailable');

  const masterParams = new URLSearchParams({ token, expires, asn });
  if (canFhd) masterParams.set('h', '1');
  if (opts.cdnFlag === '0' || opts.cdnFlag === '1') masterParams.set('cf', opts.cdnFlag);
  const masterUrl = `${playlist}${playlist.includes('?') ? '&' : '?'}${masterParams.toString()}`;

  const masterRes = await fetch(masterUrl, {
    headers: { 'User-Agent': UA, Referer: pageUrl, Origin: VIXSRC_BASE },
    signal: AbortSignal.timeout(8000),
  });
  if (!masterRes.ok) throw new Error(`VixSrc playlist HTTP ${masterRes.status}`);
  const masterRaw = await masterRes.text();
  if (!masterRaw.includes('#EXTM3U')) throw new Error('Invalid VixSrc master playlist');

  const { text: cleanedMaster, hlsSubs } = preferEnglishInMasterHls(masterRaw);
  const rewrittenMaster = rewriteHlsPlaylist(cleanedMaster, masterRes.url || masterUrl, pageUrl);
  const masterKey = `c-${hlsKeyFor(masterUrl)}`;
  hlsMemCache.set(masterKey, {
    text: rewrittenMaster,
    expiresAt: Date.now() + 12 * 60 * 1000,
  });

  // Warm English audio + matching quality variant playlist in background for faster initial buffer
  const engAudioRaw = cleanedMaster.match(/TYPE=AUDIO[^\n]*LANGUAGE="(?:eng|en)"[^\n]*URI="([^"]+)"/i)?.[1];
  const variants: { height: number; url: string }[] = [];
  const vRe = /#EXT-X-STREAM-INF:[^\n]*RESOLUTION=\d+x(\d+)[^\n]*\n([^\n]+)/g;
  let vm: RegExpExecArray | null;
  while ((vm = vRe.exec(cleanedMaster)) !== null) {
    variants.push({ height: parseInt(vm[1], 10) || 0, url: new URL(vm[2].trim(), masterUrl).href });
  }
  const cap = Number(prefQ) || 720;
  const pickVar =
    variants.filter(v => v.height > 0 && v.height <= cap).sort((a, b) => b.height - a.height)[0] ||
    variants[variants.length - 1];

  void (async () => {
    const warmChild = async (u: string) => {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Referer: pageUrl }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) return;
      const body = await r.text();
      const firstSeg = body.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
      if (firstSeg) warmCdnSegment(new URL(firstSeg, r.url || u).href, pageUrl);
    };
    await Promise.allSettled([
      engAudioRaw ? warmChild(new URL(engAudioRaw, masterUrl).href) : Promise.resolve(),
      pickVar?.url ? warmChild(pickVar.url) : Promise.resolve(),
    ]);
  })().catch(() => {});

  // Combine external VDRK subtitles with VixSrc embedded English VTT fallback if needed
  const captions = [...vdrkSubs];
  if (hlsSubs.length > 0 && !captions.some(c => /^english/i.test(c.label))) {
    const engHlsSub = hlsSubs.find(s => /^eng|english/i.test(s.lang) || /english/i.test(s.label)) || hlsSubs[0];
    const resolvedUrl = await resolveVixSrcHlsSub(new URL(engHlsSub.url, masterUrl).href, pageUrl);
    if (resolvedUrl) {
      captions.unshift({
        url: resolvedUrl,
        label: engHlsSub.label.replace(/\s*\[CC\]/i, ' (CC)'),
        format: 'vtt',
        default: true,
      });
    }
  }

  return {
    provider: 'VixSrc',
    isCinema: true,
    type,
    tmdbId,
    ...(type === 'tv' ? { s: s || 1, e: e || 1 } : {}),
    hlsUrl: `/proxy/hls?url=${encodeURIComponent(masterUrl)}&ref=${encodeURIComponent(pageUrl)}`,
    fastHlsUrl: `/api/v2/hls-mem/${masterKey}.m3u8`,
    captions,
    subtitlesCount: captions.length,
    servers: [
      { serverName: 'VixSrc Primary', mode: 'cinema', cdnFlag: '' },
      { serverName: 'VixSrc Edge Alt', mode: 'cinema', cdnFlag: '0' },
    ],
  };
}

/* ---------- AniList -> MAL -> AniSkip Enrichment (parallel, cached) ---------- */
const aniToMalCache = new Map<number, number | null>();
const aniSkipCache = new Map<
  string,
  {
    intro: { start: number; end: number };
    outro: { start: number; end: number };
    recap: { start: number; end: number };
    expiresAt: number;
  }
>();

async function resolveMalIdFromAniList(aniId: number): Promise<number | null> {
  if (aniToMalCache.has(aniId)) return aniToMalCache.get(aniId) ?? null;
  return singleflight(`al2mal:${aniId}`, async () => {
    if (aniToMalCache.has(aniId)) return aniToMalCache.get(aniId) ?? null;
    try {
      const res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
        body: JSON.stringify({
          query: 'query($id:Int){Media(id:$id,type:ANIME){idMal}}',
          variables: { id: aniId },
        }),
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { data?: { Media?: { idMal?: number | null } } };
      const malId = typeof data?.data?.Media?.idMal === 'number' ? data.data.Media.idMal : null;
      if (aniToMalCache.size > 1000) {
        const oldest = aniToMalCache.keys().next().value;
        if (oldest !== undefined) aniToMalCache.delete(oldest);
      }
      aniToMalCache.set(aniId, malId);
      return malId;
    } catch {
      return null;
    }
  });
}

async function lookupAniSkipForEmbed(embedHref: string) {
  const empty = {
    intro: { start: 0, end: 0 },
    outro: { start: 0, end: 0 },
    recap: { start: 0, end: 0 },
  };
  const m = embedHref.match(/\/ani\/(\d+)\/(\d+)\//);
  if (!m) return empty;
  const aniId = Number(m[1]);
  const epNum = Number(m[2]);
  if (!Number.isFinite(aniId) || !Number.isFinite(epNum) || epNum <= 0) return empty;

  const cacheKey = `${aniId}:${epNum}`;
  const hit = aniSkipCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { intro: hit.intro, outro: hit.outro, recap: hit.recap };
  }

  return singleflight(`aniskip:${cacheKey}`, async () => {
    const again = aniSkipCache.get(cacheKey);
    if (again && again.expiresAt > Date.now()) {
      return { intro: again.intro, outro: again.outro, recap: again.recap };
    }
    try {
      const malId = await resolveMalIdFromAniList(aniId);
      if (!malId) return empty;
      const url = `https://api.aniskip.com/v2/skip-times/${malId}/${epNum}?types=op&types=mixed-op&types=ed&types=mixed-ed&types=recap&episodeLength=0`;
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) {
        aniSkipCache.set(cacheKey, { ...empty, expiresAt: Date.now() + 30 * 60 * 1000 });
        return empty;
      }
      const json = (await res.json()) as {
        found?: boolean;
        results?: { skipType?: string; interval?: { startTime?: number; endTime?: number } }[];
      };
      const out = {
        intro: { start: 0, end: 0 },
        outro: { start: 0, end: 0 },
        recap: { start: 0, end: 0 },
      };
      for (const item of json.results || []) {
        const s = Number(item.interval?.startTime);
        const e = Number(item.interval?.endTime);
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s + 2) continue;
        if ((item.skipType === 'op' || item.skipType === 'mixed-op') && out.intro.end <= out.intro.start) {
          out.intro = { start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10 };
        } else if ((item.skipType === 'ed' || item.skipType === 'mixed-ed') && out.outro.end <= out.outro.start) {
          out.outro = { start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10 };
        } else if (item.skipType === 'recap' && out.recap.end <= out.recap.start) {
          out.recap = { start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10 };
        }
      }
      if (aniSkipCache.size > 1500) {
        const oldest = aniSkipCache.keys().next().value;
        if (oldest) aniSkipCache.delete(oldest);
      }
      aniSkipCache.set(cacheKey, { ...out, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
      return out;
    } catch {
      return empty;
    }
  });
}

async function extractNovusStreamRaw(rawEmbedUrl: string) {
  const embedUrl = parseAllowedUrl(rawEmbedUrl, ALLOWED_STREAM_HOSTS);
  if (!embedUrl) {
    throw new Error('Direct extraction supports novuscloud.buzz embeds only.');
  }

  // Kick off AniSkip lookup in parallel with embed + sourcesUrl (adds ~0ms!)
  const aniSkipPromise = lookupAniSkipForEmbed(embedUrl.href);

  const embedRes = await fetch(embedUrl.href, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: `${config.baseurl}/`,
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!embedRes.ok) throw new Error(`Embed returned HTTP ${embedRes.status}`);
  const html = await embedRes.text();
  const match = html.match(/var\s+sourcesUrl\s*=\s*['"]([^'"]+)['"]/);
  if (!match) throw new Error('Could not locate sourcesUrl in embed HTML.');

  const sourcesUrl = new URL(match[1], embedUrl.href).href;
  const srcRes = await fetch(sourcesUrl, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Referer: embedUrl.href },
    signal: AbortSignal.timeout(12000),
  });
  if (!srcRes.ok) throw new Error(`sourcesUrl returned HTTP ${srcRes.status}`);
  const json = (await srcRes.json()) as {
    sources?: { file?: string; type?: string }[];
    link?: { file?: string; type?: string };
    tracks?: { file?: string; label?: string; kind?: string; format?: string; default?: boolean }[];
    intro?: { start?: number; end?: number };
    outro?: { start?: number; end?: number };
    server?: string;
    error?: string;
  };
  if (json.error) throw new Error(String(json.error));

  const rawHls = json.sources?.[0]?.file || json.link?.file;
  if (!rawHls) throw new Error('No HLS source returned by upstream.');

  const absHls = new URL(rawHls, embedUrl.href).href;
  const refEnc = encodeURIComponent(embedUrl.href);
  const rawCaptions = (json.tracks || [])
    .filter(t => t.file && (t.kind === 'captions' || t.kind === 'subtitles'))
    .map(t => {
      const absSub = new URL(t.file!, embedUrl.href).href;
      const fmt =
        (t.format || '').toLowerCase() ||
        (absSub.includes('.ass') ? 'ass' : absSub.includes('.srt') ? 'srt' : 'vtt');
      return {
        label: t.label || 'Subtitles',
        default: Boolean(t.default),
        format: fmt,
        rawUrl: absSub,
        url: `/proxy/sub?url=${encodeURIComponent(absSub)}&ref=${refEnc}&fmt=${encodeURIComponent(fmt)}`,
      };
    });

  const hasValidRange = (r?: { start?: number; end?: number }) =>
    Boolean(r && Number.isFinite(r.start) && Number.isFinite(r.end) && Number(r.end) > Number(r.start) + 2);

  let intro = hasValidRange(json.intro)
    ? { start: Number(json.intro!.start), end: Number(json.intro!.end) }
    : { start: 0, end: 0 };
  let outro = hasValidRange(json.outro)
    ? { start: Number(json.outro!.start), end: Number(json.outro!.end) }
    : { start: 0, end: 0 };
  let recap = { start: 0, end: 0 };

  if (!hasValidRange(intro) || !hasValidRange(outro)) {
    const aniSkip = await Promise.race([aniSkipPromise, sleep(450).then(() => null)]);
    if (aniSkip) {
      if (!hasValidRange(intro) && hasValidRange(aniSkip.intro)) intro = aniSkip.intro;
      if (!hasValidRange(outro) && hasValidRange(aniSkip.outro)) outro = aniSkip.outro;
      if (hasValidRange(aniSkip.recap)) recap = aniSkip.recap;
    }
  } else {
    void aniSkipPromise;
  }

  return {
    embedHref: embedUrl.href,
    server: json.server || 'HD-1',
    directHlsUrl: absHls,
    hlsUrl: `/proxy/hls?url=${encodeURIComponent(absHls)}&ref=${refEnc}`,
    intro,
    outro,
    recap,
    captions: rawCaptions.map(({ rawUrl: _raw, ...rest }) => rest),
    rawCaptions,
  };
}

async function extractNovusStream(rawEmbedUrl: string) {
  const hit = extractCache.get(rawEmbedUrl);
  if (hit && hit.expiresAt > Date.now()) return hit.data;
  return singleflight(`extract:${rawEmbedUrl}`, async () => {
    const again = extractCache.get(rawEmbedUrl);
    if (again && again.expiresAt > Date.now()) return again.data;
    const data = await extractNovusStreamRaw(rawEmbedUrl);
    if (extractCache.size > 300) {
      const oldest = extractCache.keys().next().value;
      if (oldest) extractCache.delete(oldest);
    }
    extractCache.set(rawEmbedUrl, { data, expiresAt: Date.now() + 12 * 60 * 1000 });
    return data;
  });
}

function parseMasterVariants(masterText: string, masterUrl: string) {
  const lines = masterText.split(/\r?\n/);
  const audioLine = lines.find(l => l.startsWith('#EXT-X-MEDIA') && l.includes('TYPE=AUDIO'));
  const audioUriMatch = audioLine?.match(/URI="([^"]+)"/);
  const audioUrl = audioUriMatch ? new URL(audioUriMatch[1], masterUrl).href : null;

  const variants: { height: number; bandwidth: number; url: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const resMatch = lines[i].match(/RESOLUTION=\d+x(\d+)/);
    const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/);
    const nextUrl = lines.slice(i + 1).find(l => l.trim() && !l.trim().startsWith('#'));
    if (nextUrl) {
      variants.push({
        height: resMatch ? Number(resMatch[1]) : 0,
        bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
        url: new URL(nextUrl.trim(), masterUrl).href,
      });
    }
  }
  variants.sort((a, b) => a.height - b.height || a.bandwidth - b.bandwidth);
  return { audioUrl, variants };
}

function parseTotalDuration(playlistText: string): number {
  let sum = 0;
  for (const m of playlistText.matchAll(/#EXTINF:([0-9.]+)/g)) {
    sum += Number(m[1]) || 0;
  }
  return sum;
}

async function startDownloadJob(job: DownloadJob, embedUrl: string): Promise<void> {
  try {
    job.status = 'downloading';
    await saveDownloads();

    const extracted = await extractNovusStream(embedUrl);
    const masterRes = await fetch(extracted.directHlsUrl, {
      headers: { 'User-Agent': UA, Referer: extracted.embedHref },
      signal: AbortSignal.timeout(15000),
    });
    if (!masterRes.ok) throw new Error(`Master playlist HTTP ${masterRes.status}`);
    const masterText = await masterRes.text();
    const { audioUrl, variants } = parseMasterVariants(masterText, masterRes.url || extracted.directHlsUrl);

    if (variants.length === 0) throw new Error('No playable video variants found in master playlist.');

    const targetHeight = Number(job.quality) || 0;
    let chosen = variants[0];
    if (targetHeight > 0) {
      const exactOrUnder = [...variants].reverse().find(v => v.height > 0 && v.height <= targetHeight);
      chosen = exactOrUnder || variants[0];
    } else {
      chosen = variants[variants.length - 1];
    }

    // Grab video playlist duration so progress % is accurate
    try {
      const childRes = await fetch(chosen.url, {
        headers: { 'User-Agent': UA, Referer: extracted.embedHref },
        signal: AbortSignal.timeout(15000),
      });
      if (childRes.ok) {
        const childText = await childRes.text();
        job.durationSec = parseTotalDuration(childText);
      }
    } catch {
      /* fallback keeps duration 0 */
    }

    const baseName = sanitizeFileBase(
      `${job.animeTitle}-ep${String(job.episodeNumber).padStart(2, '0')}-${job.audioType}-${chosen.height || 'auto'}p-${job.id.slice(0, 6)}`
    );
    const mp4Name = `${baseName}.mp4`;
    const mp4Path = join(DOWNLOADS_DIR, mp4Name);

    // Download & convert default caption track alongside if available
    const defaultCap = extracted.rawCaptions.find(c => c.default) || extracted.rawCaptions[0];
    if (defaultCap) {
      try {
        const subRes = await fetch(defaultCap.rawUrl, {
          headers: { 'User-Agent': UA, Referer: extracted.embedHref },
          signal: AbortSignal.timeout(12000),
        });
        if (subRes.ok) {
          const rawSub = await subRes.text();
          const vtt =
            defaultCap.format === 'ass' || defaultCap.format === 'ssa' || rawSub.includes('[Events]')
              ? assToVtt(rawSub)
              : defaultCap.format === 'srt' || !rawSub.trimStart().startsWith('WEBVTT')
                ? srtToVtt(rawSub)
                : rawSub;
          const subName = `${baseName}.vtt`;
          await writeFile(join(DOWNLOADS_DIR, subName), vtt, 'utf8');
          job.subFileName = subName;
        }
      } catch {
        /* optional subtitle */
      }
    }

    const hlsInputFlags = [
      '-allowed_extensions', 'ALL',
      '-allowed_segment_extensions', 'ALL',
      '-extension_picky', '0',
      '-headers', `Referer: ${extracted.embedHref}\r\nUser-Agent: ${UA}\r\n`,
    ];
    const args = ['-y', '-loglevel', 'error', ...hlsInputFlags, '-i', chosen.url];
    if (audioUrl) {
      args.push(...hlsInputFlags, '-i', audioUrl);
      args.push('-map', '0:v:0', '-map', '1:a:0');
    }
    args.push('-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', '-progress', 'pipe:1', mp4Path);

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    activeProcs.set(job.id, proc);

    let errBuf = '';
    proc.stderr?.on('data', chunk => {
      errBuf += String(chunk);
      if (errBuf.length > 2000) errBuf = errBuf.slice(-2000);
    });

    let progBuf = '';
    proc.stdout?.on('data', chunk => {
      progBuf += String(chunk);
      const lines = progBuf.split(/\r?\n/);
      progBuf = lines.pop() || '';
      for (const line of lines) {
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim();
        if (k === 'out_time_ms' && job.durationSec > 0) {
          const sec = Number(v) / 1_000_000;
          if (Number.isFinite(sec)) {
            job.progress = Math.min(99, Math.max(0, Math.round((sec / job.durationSec) * 100)));
          }
        } else if (k === 'total_size') {
          const bytes = Number(v);
          if (Number.isFinite(bytes)) job.downloadedBytes = bytes;
        } else if (k === 'speed') {
          job.speed = v;
        }
      }
    });

    proc.on('error', async err => {
      activeProcs.delete(job.id);
      job.status = 'failed';
      job.error = err.message;
      job.finishedAt = Date.now();
      await saveDownloads();
    });

    proc.on('close', async code => {
      activeProcs.delete(job.id);
      if (job.status === 'canceled') {
        await unlink(mp4Path).catch(() => {});
        await saveDownloads();
        return;
      }
      if (code === 0 && existsSync(mp4Path)) {
        job.status = 'completed';
        job.progress = 100;
        job.fileName = mp4Name;
        job.downloadedBytes = statSync(mp4Path).size;
        job.finishedAt = Date.now();
      } else {
        job.status = 'failed';
        job.error = errBuf.trim() || `ffmpeg exited with code ${code}`;
        job.finishedAt = Date.now();
        await unlink(mp4Path).catch(() => {});
      }
      await saveDownloads();
    });
  } catch (err) {
    activeProcs.delete(job.id);
    job.status = 'failed';
    job.error = err instanceof Error ? err.message : 'Download failed';
    job.finishedAt = Date.now();
    await saveDownloads();
  }
}

/* ---------- Hono App ---------- */
const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Range'],
    exposeHeaders: ['Content-Length', 'Content-Range', 'X-Cache'],
  })
);

app.get('/ping', c =>
  c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: 'node-prototype',
  })
);

app.get('/vendor/hls.min.js', async c => {
  const content = await readFile(HLS_JS_PATH);
  return c.body(content, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=86400',
  });
});

/* ---------- Badges (ChatGPT-generated monochrome stamps) ---------- */
app.get('/api/v2/badges', async c => {
  try {
    const files = await readdir(BADGES_DIR);
    const items = files
      .filter(f => /\.(png|webp|jpg|jpeg|svg)$/i.test(f))
      .sort()
      .map(f => ({
        file: f,
        label: f
          .replace(/^badge-/, '')
          .replace(/\.[^.]+$/, '')
          .replace(/[-_]+/g, ' '),
        url: `/assets/badges/${encodeURIComponent(f)}`,
      }));
    return success(c, items);
  } catch {
    return success(c, []);
  }
});

app.get('/api/v2/avatars', async c => {
  try {
    const raw = await readFile(AVATARS_META_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return success(c, Array.isArray(parsed) ? parsed : []);
  } catch {
    return success(c, []);
  }
});

/* ---------- Profiles & Library API ---------- */
function findProfile(id: string): UserProfile | undefined {
  return store.profiles.find(p => p.id === id);
}

app.get('/api/v2/profiles', c => {
  return success(c, {
    activeProfileId: store.activeProfileId,
    profiles: store.profiles,
  });
});

app.post('/api/v2/profiles', async c => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<UserProfile>;
  const name = String(body.name || '').trim().slice(0, 40);
  if (!name) return fail(c, 'Profile name is required', 400);
  const rawHandle = String(body.handle || `@${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`).trim();
  const handle = (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`).slice(0, 28);
  const profile: UserProfile = {
    id: randomUUID().slice(0, 8),
    name,
    handle,
    bio: String(body.bio || '').trim().slice(0, 180),
    titleTag: String(body.titleTag || 'Viewer').trim().slice(0, 32),
    favoriteGenre: String(body.favoriteGenre || '').trim().slice(0, 32),
    location: String(body.location || '').trim().slice(0, 48),
    quote: String(body.quote || '').trim().slice(0, 140),
    bannerUrl: typeof body.bannerUrl === 'string' && body.bannerUrl.startsWith('http') ? body.bannerUrl : null,
    avatarBadge: body.avatarBadge || null,
    profileBadges: Array.isArray(body.profileBadges) ? body.profileBadges.slice(0, 6) : [],
    accentStyle:
      body.accentStyle === 'outline' || body.accentStyle === 'double' ? body.accentStyle : 'solid',
    createdAt: Date.now(),
    favorites: [],
    following: [],
    watchlist: {},
    progress: {},
    history: [],
    settings: { ...DEFAULT_SETTINGS, ...(body.settings || {}) },
  };
  store.profiles.push(profile);
  store.activeProfileId = profile.id;
  await saveStore();
  return success(c, { activeProfileId: store.activeProfileId, profile }, 201);
});

app.post('/api/v2/profiles/:id/activate', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  store.activeProfileId = p.id;
  await saveStore();
  return success(c, { activeProfileId: p.id, profile: p });
});

app.patch('/api/v2/profiles/:id', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const body = (await c.req.json().catch(() => ({}))) as Partial<UserProfile>;
  if (typeof body.name === 'string' && body.name.trim()) p.name = body.name.trim().slice(0, 40);
  if (typeof body.handle === 'string') {
    const h = body.handle.trim();
    p.handle = (h ? (h.startsWith('@') ? h : `@${h}`) : p.handle).slice(0, 28);
  }
  if (typeof body.bio === 'string') p.bio = body.bio.trim().slice(0, 180);
  if (typeof body.titleTag === 'string') p.titleTag = body.titleTag.trim().slice(0, 32);
  if (typeof body.favoriteGenre === 'string') p.favoriteGenre = body.favoriteGenre.trim().slice(0, 32);
  if (typeof body.location === 'string') p.location = body.location.trim().slice(0, 48);
  if (typeof body.quote === 'string') p.quote = body.quote.trim().slice(0, 140);
  if (body.bannerUrl === null) p.bannerUrl = null;
  else if (typeof body.bannerUrl === 'string' && /^https?:\/\//.test(body.bannerUrl)) p.bannerUrl = body.bannerUrl;
  if (body.avatarBadge === null || typeof body.avatarBadge === 'string') p.avatarBadge = body.avatarBadge;
  if (Array.isArray(body.profileBadges)) {
    p.profileBadges = body.profileBadges.filter(x => typeof x === 'string').slice(0, 6);
  }
  if (body.accentStyle === 'solid' || body.accentStyle === 'outline' || body.accentStyle === 'double') {
    p.accentStyle = body.accentStyle;
  }
  if (body.settings && typeof body.settings === 'object') {
    p.settings = { ...p.settings, ...body.settings };
  }
  await saveStore();
  return success(c, p);
});

app.delete('/api/v2/profiles/:id', async c => {
  if (store.profiles.length <= 1) return fail(c, 'Cannot delete the only profile.', 400);
  const id = c.req.param('id');
  const idx = store.profiles.findIndex(p => p.id === id);
  if (idx === -1) return fail(c, 'Profile not found', 404);
  store.profiles.splice(idx, 1);
  if (store.activeProfileId === id) {
    store.activeProfileId = store.profiles[0].id;
  }
  await saveStore();
  return success(c, { activeProfileId: store.activeProfileId, profiles: store.profiles });
});

app.post('/api/v2/profiles/:id/favorite', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const body = (await c.req.json().catch(() => ({}))) as Partial<ShowStub>;
  if (!body.id) return fail(c, 'Show id is required', 400);
  const existingIdx = p.favorites.findIndex(f => f.id === body.id);
  let favorited = false;
  if (existingIdx >= 0) {
    p.favorites.splice(existingIdx, 1);
    favorited = false;
  } else {
    p.favorites.unshift({
      id: body.id,
      title: String(body.title || body.id),
      poster: body.poster || null,
      type: body.type || null,
      episodes: body.episodes || undefined,
      addedAt: Date.now(),
    });
    favorited = true;
  }
  await saveStore();
  return success(c, { favorited, favorites: p.favorites });
});

app.post('/api/v2/profiles/:id/follow', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const body = (await c.req.json().catch(() => ({}))) as Partial<FollowEntry>;
  if (!body.id || !body.name) return fail(c, 'id and name are required', 400);
  if (!Array.isArray(p.following)) p.following = [];
  const idx = p.following.findIndex(f => f.id === body.id);
  let following = false;
  if (idx >= 0) {
    p.following.splice(idx, 1);
    following = false;
  } else {
    p.following.unshift({
      id: body.id,
      type: body.type === 'people' ? 'people' : 'character',
      name: String(body.name).slice(0, 80),
      japanese: body.japanese || null,
      imageUrl: body.imageUrl || null,
      role: body.role || null,
      animeTitle: body.animeTitle || null,
      followedAt: Date.now(),
    });
    following = true;
  }
  await saveStore();
  return success(c, { following, followingList: p.following });
});

app.post('/api/v2/profiles/:id/watchlist', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const body = (await c.req.json().catch(() => ({}))) as Partial<WatchlistEntry> & {
    status?: (typeof WATCHLIST_STATUSES)[number];
  };
  if (!body.id) return fail(c, 'Show id is required', 400);
  const status = body.status && WATCHLIST_STATUSES.includes(body.status) ? body.status : 'none';
  if (status === 'none' && (body.rating === undefined || body.rating === null) && !body.note) {
    delete p.watchlist[body.id];
  } else if (status === 'none') {
    delete p.watchlist[body.id];
  } else {
    const prev = p.watchlist[body.id];
    const ratingVal =
      typeof body.rating === 'number' && body.rating >= 1 && body.rating <= 10
        ? Math.round(body.rating)
        : body.rating === null
          ? null
          : prev?.rating ?? null;
    p.watchlist[body.id] = {
      id: body.id,
      title: String(body.title || prev?.title || body.id),
      poster: body.poster ?? prev?.poster ?? null,
      type: body.type ?? prev?.type ?? null,
      episodes: body.episodes ?? prev?.episodes,
      addedAt: prev?.addedAt || Date.now(),
      status,
      rating: ratingVal,
      note: typeof body.note === 'string' ? body.note.slice(0, 400) : prev?.note || '',
      updatedAt: Date.now(),
    };
  }
  await saveStore();
  return success(c, { watchlist: p.watchlist });
});

app.post('/api/v2/profiles/:id/progress', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const rawBody = await c.req.text().catch(() => '');
  let body: Partial<ProgressEntry> = {};
  try {
    body = rawBody ? (JSON.parse(rawBody) as Partial<ProgressEntry>) : {};
  } catch {
    body = {};
  }
  if (!body.animeId || !body.episodeId) return fail(c, 'animeId and episodeId are required', 400);
  const entry: ProgressEntry = {
    animeId: body.animeId,
    title: String(body.title || body.animeId),
    poster: body.poster || null,
    episodeId: body.episodeId,
    episodeNumber: Number(body.episodeNumber) || 1,
    episodeTitle: body.episodeTitle || null,
    audioType: body.audioType === 'dub' ? 'dub' : 'sub',
    currentTime: Math.max(0, Number(body.currentTime) || 0),
    duration: Math.max(0, Number(body.duration) || 0),
    completed: Boolean(body.completed),
    updatedAt: Date.now(),
  };
  p.progress[body.animeId] = entry;

  // Record in history (dedupe top entry if same anime+episode)
  const top = p.history[0];
  if (!top || top.animeId !== entry.animeId || top.episodeId !== entry.episodeId) {
    p.history.unshift({
      animeId: entry.animeId,
      title: entry.title,
      poster: entry.poster,
      episodeId: entry.episodeId,
      episodeNumber: entry.episodeNumber,
      episodeTitle: entry.episodeTitle,
      audioType: entry.audioType,
      watchedAt: entry.updatedAt,
    });
    if (p.history.length > 150) p.history.length = 150;
  } else {
    top.watchedAt = entry.updatedAt;
  }

  await saveStore();
  return success(c, { progress: p.progress, history: p.history });
});

app.delete('/api/v2/profiles/:id/progress/:animeId', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  delete p.progress[c.req.param('animeId')];
  await saveStore();
  return success(c, { progress: p.progress });
});

app.delete('/api/v2/profiles/:id/history', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  p.history = [];
  await saveStore();
  return success(c, { history: [] });
});

app.get('/api/v2/profiles/:id/export', c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  return new Response(JSON.stringify(p, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="komadeck-${sanitizeFileBase(p.name)}.json"`,
    },
  });
});

app.post('/api/v2/profiles/:id/import', async c => {
  const p = findProfile(c.req.param('id'));
  if (!p) return fail(c, 'Profile not found', 404);
  const body = (await c.req.json().catch(() => null)) as Partial<UserProfile> | null;
  if (!body || typeof body !== 'object') return fail(c, 'Invalid JSON backup', 400);
  if (typeof body.name === 'string' && body.name.trim()) p.name = body.name.trim().slice(0, 40);
  if (typeof body.handle === 'string') p.handle = body.handle.trim().slice(0, 28);
  if (typeof body.bio === 'string') p.bio = body.bio.trim().slice(0, 180);
  if (typeof body.titleTag === 'string') p.titleTag = body.titleTag.trim().slice(0, 32);
  if (typeof body.favoriteGenre === 'string') p.favoriteGenre = body.favoriteGenre.trim().slice(0, 32);
  if (typeof body.location === 'string') p.location = body.location.trim().slice(0, 48);
  if (typeof body.quote === 'string') p.quote = body.quote.trim().slice(0, 140);
  if (body.bannerUrl === null) p.bannerUrl = null;
  else if (typeof body.bannerUrl === 'string' && /^https?:\/\//.test(body.bannerUrl)) p.bannerUrl = body.bannerUrl;
  if (body.avatarBadge === null || typeof body.avatarBadge === 'string') p.avatarBadge = body.avatarBadge;
  if (Array.isArray(body.profileBadges)) p.profileBadges = body.profileBadges.slice(0, 6);
  if (Array.isArray(body.favorites)) p.favorites = body.favorites;
  if (body.watchlist && typeof body.watchlist === 'object') p.watchlist = body.watchlist;
  if (body.progress && typeof body.progress === 'object') p.progress = body.progress;
  if (Array.isArray(body.history)) p.history = body.history.slice(0, 150);
  if (body.settings && typeof body.settings === 'object') {
    p.settings = { ...DEFAULT_SETTINGS, ...body.settings };
  }
  await saveStore();
  return success(c, p);
});

/* ---------- Downloads API (ffmpeg HLS -> MP4) ---------- */
app.get('/api/v2/downloads', c => success(c, downloads));

app.post('/api/v2/downloads', async c => {
  const body = (await c.req.json().catch(() => ({}))) as {
    animeId?: string;
    animeTitle?: string;
    poster?: string | null;
    episodeId?: string;
    episodeNumber?: number;
    episodeTitle?: string | null;
    audioType?: 'sub' | 'dub';
    embedUrl?: string;
    quality?: string;
  };
  if (!body.embedUrl || !parseAllowedUrl(body.embedUrl, ALLOWED_STREAM_HOSTS)) {
    return fail(c, 'Download requires a valid novuscloud.buzz (s-3 · Ad-Free) source URL.', 400);
  }
  if (!body.animeId || !body.episodeId) {
    return fail(c, 'animeId and episodeId are required.', 400);
  }

  const job: DownloadJob = {
    id: randomUUID(),
    animeId: body.animeId,
    animeTitle: String(body.animeTitle || body.animeId),
    poster: body.poster || null,
    episodeId: body.episodeId,
    episodeNumber: Number(body.episodeNumber) || 1,
    episodeTitle: body.episodeTitle || null,
    audioType: body.audioType === 'dub' ? 'dub' : 'sub',
    quality: String(body.quality || '720'),
    status: 'queued',
    progress: 0,
    downloadedBytes: 0,
    durationSec: 0,
    speed: '',
    fileName: null,
    subFileName: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  downloads.unshift(job);
  await saveDownloads();
  void startDownloadJob(job, body.embedUrl);
  return success(c, job, 202);
});

app.post('/api/v2/downloads/:id/cancel', async c => {
  const job = downloads.find(d => d.id === c.req.param('id'));
  if (!job) return fail(c, 'Download not found', 404);
  job.status = 'canceled';
  job.finishedAt = Date.now();
  const proc = activeProcs.get(job.id);
  if (proc) {
    proc.kill('SIGTERM');
    activeProcs.delete(job.id);
  }
  await saveDownloads();
  return success(c, job);
});

app.delete('/api/v2/downloads/:id', async c => {
  const id = c.req.param('id');
  const idx = downloads.findIndex(d => d.id === id);
  if (idx === -1) return fail(c, 'Download not found', 404);
  const [job] = downloads.splice(idx, 1);
  const proc = activeProcs.get(id);
  if (proc) {
    proc.kill('SIGTERM');
    activeProcs.delete(id);
  }
  if (job.fileName) await unlink(join(DOWNLOADS_DIR, job.fileName)).catch(() => {});
  if (job.subFileName) await unlink(join(DOWNLOADS_DIR, job.subFileName)).catch(() => {});
  await saveDownloads();
  return success(c, { deleted: id });
});

app.get('/api/v2/downloads/:id/file', c => {
  const job = downloads.find(d => d.id === c.req.param('id'));
  if (!job || !job.fileName || job.status !== 'completed') {
    return fail(c, 'Completed file not found', 404);
  }
  const fullPath = join(DOWNLOADS_DIR, job.fileName);
  if (!existsSync(fullPath)) return fail(c, 'File missing on disk', 404);

  const stat = statSync(fullPath);
  const total = stat.size;
  const inline = c.req.query('inline') === '1';
  const disp = `${inline ? 'inline' : 'attachment'}; filename="${job.fileName}"`;
  const range = c.req.header('range');

  if (range) {
    const m = range.match(/bytes=(\d+)-(\d*)/);
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    const stream = createReadStream(fullPath, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Disposition': disp,
      },
    });
  }

  const stream = createReadStream(fullPath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Content-Disposition': disp,
    },
  });
});

app.get('/api/v2/downloads/:id/sub', c => {
  const job = downloads.find(d => d.id === c.req.param('id'));
  if (!job || !job.subFileName) return fail(c, 'Subtitle file not found', 404);
  const fullPath = join(DOWNLOADS_DIR, job.subFileName);
  if (!existsSync(fullPath)) return fail(c, 'Subtitle file missing on disk', 404);
  const stream = createReadStream(fullPath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Content-Disposition': `attachment; filename="${job.subFileName}"`,
    },
  });
});

/* ---------- SWR + Singleflight cache middleware for upstream GET /api/v2/* ---------- */
const swrRefreshing = new Set<string>();

app.use('/api/v2/*', async (c, next) => {
  if (c.req.method !== 'GET') return next();
  if (c.req.header('x-swr-revalidate') === '1') return next();
  const ttl = cacheTtlForPath(c.req.path);
  if (ttl <= 0) return next();

  const key = c.req.url;
  const now = Date.now();
  const hit = responseCache.get(key);
  if (hit && hit.freshUntil > now) {
    return maybeCompressedResponse(c, hit.body, hit.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Cache': 'HIT',
    });
  }
  if (hit && hit.staleUntil > now) {
    if (!swrRefreshing.has(key)) {
      swrRefreshing.add(key);
      void app
        .request(new Request(key, { headers: { 'x-swr-revalidate': '1' } }))
        .then(async res => {
          if (res.status === 200) {
            const text = await res.text();
            responseCache.set(key, {
              body: text,
              status: 200,
              freshUntil: Date.now() + ttl,
              staleUntil: Date.now() + Math.min(ttl * 5, 45 * 60 * 1000),
            });
          }
        })
        .catch(() => {})
        .finally(() => swrRefreshing.delete(key));
    }
    return maybeCompressedResponse(c, hit.body, hit.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Cache': 'STALE',
    });
  }

  const fetched = await singleflight(`api:${key}`, async () => {
    await next();
    const status = c.res.status;
    if (c.res.headers.get('content-encoding')) {
      return { status, text: '', bypass: true };
    }
    const text = await c.res.clone().text();
    if (status === 200) {
      if (responseCache.size > 500) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey) responseCache.delete(oldestKey);
      }
      responseCache.set(key, {
        body: text,
        status,
        freshUntil: Date.now() + ttl,
        staleUntil: Date.now() + Math.min(ttl * 5, 45 * 60 * 1000),
      });
    }
    return { status, text, bypass: false };
  });

  if (fetched.bypass) return;
  return maybeCompressedResponse(c, fetched.text, fetched.status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Cache': 'MISS',
  });
});

// Fast token-cached overrides for episodes & servers
app.get('/api/v2/episodes/:id', async (c: Context) => {
  const id = c.req.param('id');
  if (!id) throw new validationError('id is required');
  const data = await cachedSiteAjax<{
    status?: number;
    success?: boolean;
    result?: string;
    episodes?: EpisodeJson[];
  }>(`/ajax/episodes?id=${encodeURIComponent(animeNumId(id))}`);
  if (data.status !== undefined && data.status !== 200) {
    throw new validationError('make sure the id is correct', { validIdEX: 'one-piece-12' });
  }
  if (typeof data.result === 'string') {
    return success(c, extractEpisodesFromHtml(data.result));
  }
  if (data.success === false || !Array.isArray(data.episodes)) {
    throw new validationError('make sure the id is correct', { validIdEX: 'one-piece-12' });
  }
  return success(c, extractEpisodes(data.episodes));
});

app.get('/api/v2/servers/:episodeId', async (c: Context) => {
  const episodeId = c.req.param('episodeId');
  if (!episodeId) throw new validationError('episodeId is required');
  const type = (c.req.query('type') || 'sub').toLowerCase();
  if (type !== 'sub' && type !== 'dub') throw new validationError('type must be sub or dub');
  return success(c, await getEpisodeServers(episodeId, type as ServerType));
});

// Combined 1-round-trip playback endpoint: servers + extract + RAM HLS playlists + optional CDN edge warm
app.get('/api/v2/play/:episodeId', async (c: Context) => {
  const episodeId = c.req.param('episodeId');
  if (!episodeId) throw new validationError('episodeId is required');
  const type = (c.req.query('type') || 'sub').toLowerCase();
  if (type !== 'sub' && type !== 'dub') throw new validationError('type must be sub or dub');
  const prefQ = c.req.query('q') || '720';
  const resumeSec = Math.max(0, Number(c.req.query('t')) || 0);
  const warm = c.req.query('warm') !== '0';

  const srvPayload = await getEpisodeServers(episodeId, type as ServerType);
  const sortedServers = [...(srvPayload.servers || [])].sort(
    (a, b) =>
      Number(Boolean(b.iframe?.includes('novuscloud.buzz'))) -
      Number(Boolean(a.iframe?.includes('novuscloud.buzz')))
  );

  const directIdx = sortedServers.findIndex(s => s.iframe?.includes('novuscloud.buzz'));
  let extractedPublic: Record<string, unknown> | null = null;
  let extractError: string | null = null;

  if (directIdx >= 0 && sortedServers[directIdx].iframe) {
    try {
      const full = await extractNovusStream(sortedServers[directIdx].iframe!);
      const fastHlsUrl = await prepareFastHls(full, prefQ, resumeSec, warm);
      const { rawCaptions: _r, embedHref: _e, ...pub } = full;
      extractedPublic = { ...pub, fastHlsUrl };
    } catch (err) {
      extractError = err instanceof Error ? err.message : 'Extraction failed';
    }
  }

  return maybeCompressedResponse(
    c,
    JSON.stringify({
      success: true,
      data: {
        episodeId,
        type,
        servers: sortedServers,
        serverIndex: directIdx >= 0 ? directIdx : 0,
        extracted: extractedPublic,
        extractError,
      },
    }),
    200,
    { 'Content-Type': 'application/json; charset=utf-8' }
  );
});

app.get('/api/v2/hls-mem/:key', async c => {
  const key = c.req.param('key').replace(/\.m3u8$/i, '');
  const hit = hlsMemCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return maybeCompressedResponse(c, hit.text, 200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'public, max-age=600',
      'X-Cache': 'HIT',
    });
  }
  const idx = hlsUrlIndex.get(key);
  if (!idx) return fail(c, 'Playlist cache expired', 404);
  try {
    const fetched = await fetchChildPlaylistCached(idx.rawUrl, idx.refUrl);
    return maybeCompressedResponse(c, fetched.text, 200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'public, max-age=600',
      'X-Cache': 'MISS',
    });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Playlist fetch error', 502);
  }
});

app.get('/api/v2/extract', async c => {
  const rawUrl = c.req.query('url') || '';
  const prefQ = c.req.query('q') || '720';
  const resumeSec = Math.max(0, Number(c.req.query('t')) || 0);
  const warm = c.req.query('warm') === '1';
  try {
    const data = await extractNovusStream(rawUrl);
    const fastHlsUrl = await prepareFastHls(data, prefQ, resumeSec, warm);
    const { rawCaptions: _r, embedHref: _e, ...publicData } = data;
    return success(c, { ...publicData, fastHlsUrl });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Extraction failed', 502);
  }
});

app.get('/proxy/hls', async c => {
  const target = parseAllowedUrl(c.req.query('url') || '', ALLOWED_STREAM_HOSTS);
  if (!target) return fail(c, 'Disallowed or invalid stream URL', 400);
  const refUrl =
    parseAllowedUrl(c.req.query('ref') || '', ALLOWED_STREAM_HOSTS)?.href ||
    `https://${target.hostname}/`;

  const reqHeaders: Record<string, string> = { 'User-Agent': UA, Referer: refUrl };
  if (target.hostname === 'vixsrc.to') reqHeaders.Origin = VIXSRC_BASE;
  const range = c.req.header('range');
  if (range) reqHeaders.Range = range;

  try {
    const res = await fetch(target.href, { headers: reqHeaders, signal: AbortSignal.timeout(20000) });
    if (!res.ok && res.status !== 206) {
      return fail(c, `Upstream stream HTTP ${res.status}`, res.status >= 400 && res.status < 600 ? res.status : 502);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      ct.includes('mpegurl') ||
      ct.includes('x-mpegurl') ||
      target.pathname.endsWith('.m3u8') ||
      (target.hostname === 'vixsrc.to' && target.pathname.startsWith('/playlist/'));
    if (isPlaylist) {
      const rawText = await res.text();
      const { text: cleanedText } = preferEnglishInMasterHls(rawText);
      return c.body(rewriteHlsPlaylist(cleanedText, res.url || target.href, refUrl), 200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-store',
      });
    }
    const outHeaders = new Headers();
    const resolvedCt = target.pathname.endsWith('.vtt')
      ? 'text/vtt; charset=utf-8'
      : res.headers.get('content-type') || 'video/mp2t';
    outHeaders.set('Content-Type', resolvedCt);
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = res.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    outHeaders.set('Cache-Control', 'public, max-age=300');
    return new Response(res.body, { status: res.status, headers: outHeaders });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Stream proxy error', 502);
  }
});

app.get('/proxy/sub', async c => {
  const target = parseAllowedUrl(c.req.query('url') || '', ALLOWED_STREAM_HOSTS);
  if (!target) return fail(c, 'Disallowed or invalid subtitle URL', 400);
  const fmt = (c.req.query('fmt') || '').toLowerCase();
  const refUrl =
    parseAllowedUrl(c.req.query('ref') || '', ALLOWED_STREAM_HOSTS)?.href ||
    `https://${target.hostname}/`;

  const cacheKey = `${target.href}|${fmt}`;
  const hit = subCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return maybeCompressedResponse(c, hit.vtt, 200, {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Cache': 'HIT',
    });
  }

  try {
    const vtt = await singleflight(`sub:${cacheKey}`, async () => {
      const res = await fetch(target.href, {
        headers: { 'User-Agent': UA, Referer: refUrl },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Upstream subtitle HTTP ${res.status}`);
      const raw = await res.text();
      let converted = raw;
      if (fmt === 'ass' || fmt === 'ssa' || raw.includes('[Events]')) converted = assToVtt(raw);
      else if (fmt === 'srt' || !raw.trimStart().startsWith('WEBVTT')) converted = srtToVtt(raw);
      if (subCache.size > 200) {
        const oldest = subCache.keys().next().value;
        if (oldest) subCache.delete(oldest);
      }
      subCache.set(cacheKey, { vtt: converted, expiresAt: Date.now() + 15 * 60 * 1000 });
      return converted;
    });
    return maybeCompressedResponse(c, vtt, 200, {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Cache': 'MISS',
    });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Subtitle fetch error', 502);
  }
});

app.get('/proxy/image', async c => {
  const parsed = parseAllowedUrl(c.req.query('url') || '', ALLOWED_IMAGE_HOSTS);
  if (!parsed) return fail(c, 'Disallowed or invalid image URL', 400);
  const urlStr = parsed.toString();
  const hit = imgCache.get(urlStr);
  if (hit && hit.expiresAt > Date.now()) {
    return new Response(new Uint8Array(hit.buf), {
      status: 200,
      headers: {
        'Content-Type': hit.contentType,
        'Content-Length': String(hit.buf.byteLength),
        'Cache-Control': 'public, max-age=86400, immutable',
        'X-Cache': 'HIT',
      },
    });
  }

  const host = parsed.hostname.toLowerCase();
  const isWiki = host.endsWith('wikimedia.org') || host.endsWith('wikipedia.org');
  const referer =
    host === 'animenewsnetwork.com' || host.endsWith('.animenewsnetwork.com')
      ? 'https://www.animenewsnetwork.com/'
      : host === 'images.justwatch.com'
        ? 'https://www.justwatch.com/'
        : isWiki
          ? 'https://en.wikipedia.org/'
          : `${config.baseurl}/`;
  try {
    const entry = await singleflight(`img:${urlStr}`, async () => {
      const res = await fetch(urlStr, {
        headers: {
          'User-Agent': isWiki ? 'KomaDeck/1.0 (local media viewer)' : UA,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          Referer: referer,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Upstream image HTTP ${res.status}`);
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await res.arrayBuffer());
      putImgCache(urlStr, buf, contentType);
      return { buf, contentType };
    });
    return new Response(new Uint8Array(entry.buf), {
      status: 200,
      headers: {
        'Content-Type': entry.contentType,
        'Content-Length': String(entry.buf.byteLength),
        'Cache-Control': 'public, max-age=86400, immutable',
        'X-Cache': 'MISS',
      },
    });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Image fetch failed', 502);
  }
});

/* ---------- JustWatch Movies & TV API (via simple-justwatch-python-api) ---------- */
app.get('/api/v2/jw/popular', async c => {
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  const type = (c.req.query('type') || 'ALL').toUpperCase();
  const count = Math.max(1, Math.min(40, Number(c.req.query('count')) || 20));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const provider = (c.req.query('provider') || '').trim();
  const qs = new URLSearchParams({
    country,
    type,
    count: String(count),
    offset: String(offset),
    ...(provider ? { provider } : {}),
  });
  try {
    const data = await callJustWatch(`/popular?${qs.toString()}`);
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'JustWatch popular failed', 502);
  }
});

app.get('/api/v2/jw/search', async c => {
  const q = (c.req.query('q') || '').trim();
  if (!q) return fail(c, 'Query q is required', 400);
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  const type = (c.req.query('type') || 'ALL').toUpperCase();
  const count = Math.max(1, Math.min(30, Number(c.req.query('count')) || 20));
  const offset = Math.max(0, Number(c.req.query('offset')) || 0);
  const provider = (c.req.query('provider') || '').trim();
  const qs = new URLSearchParams({
    q,
    country,
    type,
    count: String(count),
    offset: String(offset),
    ...(provider ? { provider } : {}),
  });
  try {
    const data = await callJustWatch(`/search?${qs.toString()}`);
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'JustWatch search failed', 502);
  }
});

app.get('/api/v2/jw/details/:id', async c => {
  const id = c.req.param('id').trim();
  if (!id) return fail(c, 'id is required', 400);
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  try {
    const data = await callJustWatch(`/details?id=${encodeURIComponent(id)}&country=${encodeURIComponent(country)}`);
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'JustWatch details failed', 502);
  }
});

app.get('/api/v2/jw/episodes/:seasonId', async c => {
  const seasonId = c.req.param('seasonId').trim();
  if (!seasonId) return fail(c, 'seasonId is required', 400);
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  try {
    const data = await callJustWatch(`/episodes?id=${encodeURIComponent(seasonId)}&country=${encodeURIComponent(country)}`);
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'JustWatch episodes failed', 502);
  }
});

app.get('/api/v2/jw/providers', async c => {
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  try {
    const data = await callJustWatch(`/providers?country=${encodeURIComponent(country)}`);
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'JustWatch providers failed', 502);
  }
});

/* ---------- Rich Cast, Crew, Awards & Person Metadata (JW GraphQL + Cinemeta + TVMaze + Wikipedia) ---------- */
const WIKI_UA = 'KomaDeck/1.0 (local media viewer)';
interface RichCastEntry {
  name: string;
  character: string;
  role: string;
  imageUrl: string | null;
  personId?: number | null;
}
interface RichMetaPayload {
  jwId: string;
  imdbId: string;
  type: 'movie' | 'tv';
  originalTitle: string | null;
  awards: string | null;
  directors: string[];
  writers: string[];
  producers: string[];
  countries: string[];
  network: string | null;
  status: string | null;
  released: string | null;
  logo: string | null;
  trailers: { title: string; youtubeId: string; thumbUrl: string }[];
  cast: RichCastEntry[];
  crew: { name: string; role: string }[];
}
const richMetaCache = new Map<string, { data: RichMetaPayload; expiresAt: number }>();
const personCache = new Map<string, { data: Record<string, unknown>; expiresAt: number }>();

function proxyImgIfAllowed(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const fixed = raw.replace(/^http:\/\//i, 'https://');
  if (!parseAllowedUrl(fixed, ALLOWED_IMAGE_HOSTS)) return null;
  return `/proxy/image?url=${encodeURIComponent(fixed)}`;
}

async function fetchJwGraphqlCredits(jwId: string, country: string) {
  const query = `query($id: ID!, $c: Country!, $l: Language!) {
    node(id: $id) {
      ... on MovieOrShow {
        id
        content(country: $c, language: $l) {
          originalTitle
          productionCountries
          clips { name externalId provider sourceUrl }
          credits { role name characterName personId }
        }
      }
    }
  }`;
  const r = await fetch('https://apis.justwatch.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ query, variables: { id: jwId, c: country, l: 'en' } }),
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as {
    data?: {
      node?: {
        content?: {
          originalTitle?: string;
          productionCountries?: string[];
          clips?: { name?: string; externalId?: string; provider?: string; sourceUrl?: string }[];
          credits?: { role?: string; name?: string; characterName?: string; personId?: number }[];
        };
      };
    };
  };
  return j?.data?.node?.content || null;
}

async function fetchCinemetaMeta(type: 'movie' | 'tv', imdbId: string) {
  const kind = type === 'tv' ? 'series' : 'movie';
  const r = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(imdbId)}.json`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as {
    meta?: {
      awards?: string;
      country?: string;
      director?: string[] | null;
      writer?: string[] | null;
      cast?: string[] | null;
      released?: string;
      logo?: string;
      trailers?: { source?: string; type?: string }[];
    };
  };
  return j?.meta || null;
}

async function fetchTvMazeRich(imdbId: string) {
  const r1 = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(4500),
  });
  if (!r1.ok) return null;
  const show = (await r1.json()) as { id?: number };
  if (!show?.id) return null;
  const r2 = await fetch(`https://api.tvmaze.com/shows/${show.id}?embed[]=cast&embed[]=crew`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(5000),
  });
  if (!r2.ok) return null;
  return (await r2.json()) as {
    status?: string;
    network?: { name?: string };
    webChannel?: { name?: string };
    _embedded?: {
      cast?: {
        person?: { name?: string; image?: { medium?: string; original?: string } };
        character?: { name?: string };
      }[];
      crew?: { type?: string; person?: { name?: string } }[];
    };
  };
}

async function fetchWikiPortraits(names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(names.map(n => n.trim()).filter(Boolean))].slice(0, 24);
  if (!uniq.length) return out;
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 20) chunks.push(uniq.slice(i, i + 20));
  await Promise.allSettled(
    chunks.map(async batch => {
      const qs = new URLSearchParams({
        action: 'query',
        titles: batch.join('|'),
        prop: 'pageimages',
        pithumbsize: '300',
        redirects: '1',
        format: 'json',
      });
      const r = await fetch(`https://en.wikipedia.org/w/api.php?${qs.toString()}`, {
        headers: { 'User-Agent': WIKI_UA },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return;
      const j = (await r.json()) as {
        query?: {
          normalized?: { from: string; to: string }[];
          redirects?: { from: string; to: string }[];
          pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>;
        };
      };
      const titleToImg = new Map<string, string>();
      for (const page of Object.values(j?.query?.pages || {})) {
        if (page?.title && page?.thumbnail?.source) {
          titleToImg.set(page.title.toLowerCase(), page.thumbnail.source);
        }
      }
      const normMap = new Map<string, string>();
      for (const n of j?.query?.normalized || []) normMap.set(n.from.toLowerCase(), n.to.toLowerCase());
      for (const rd of j?.query?.redirects || []) normMap.set(rd.from.toLowerCase(), rd.to.toLowerCase());
      for (const name of batch) {
        let cur = name.toLowerCase();
        for (let step = 0; step < 3; step++) {
          const hit = titleToImg.get(cur);
          if (hit) {
            out.set(name.toLowerCase(), hit);
            break;
          }
          const next = normMap.get(cur);
          if (!next || next === cur) break;
          cur = next;
        }
      }
    })
  );
  return out;
}

app.get('/api/v2/cinema/rich-meta', async c => {
  const type: 'movie' | 'tv' = (c.req.query('type') || 'movie').toLowerCase() === 'tv' ? 'tv' : 'movie';
  const jwId = (c.req.query('jwId') || '').trim();
  const imdbId = (c.req.query('imdbId') || '').trim();
  const country = (c.req.query('country') || 'US').toUpperCase().slice(0, 2);
  if (!jwId && !imdbId) return fail(c, 'jwId or imdbId is required', 400);

  const key = `${type}:${jwId}:${imdbId}:${country}`;
  const hit = richMetaCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return success(c, hit.data);
  }

  try {
    const data = await singleflight(`richmeta:${key}`, async () => {
      const [jwRes, cmRes, tvRes] = await Promise.allSettled([
        jwId ? fetchJwGraphqlCredits(jwId, country) : Promise.resolve(null),
        imdbId ? fetchCinemetaMeta(type, imdbId) : Promise.resolve(null),
        type === 'tv' && imdbId ? fetchTvMazeRich(imdbId) : Promise.resolve(null),
      ]);

      const jw = jwRes.status === 'fulfilled' ? jwRes.value : null;
      const cm = cmRes.status === 'fulfilled' ? cmRes.value : null;
      const tv = tvRes.status === 'fulfilled' ? tvRes.value : null;

      const castMap = new Map<string, RichCastEntry>();
      const directors = new Set<string>();
      const writers = new Set<string>();
      const producers = new Set<string>();
      const crewOut: { name: string; role: string }[] = [];

      const upsertCast = (name: string, character: string, role: string, img: string | null, personId?: number | null) => {
        const cleanName = String(name || '').trim();
        if (!cleanName) return;
        const k = cleanName.toLowerCase();
        const prev = castMap.get(k);
        if (prev) {
          if (!prev.character && character) prev.character = character;
          if (!prev.imageUrl && img) prev.imageUrl = img;
          if (!prev.personId && personId) prev.personId = personId;
        } else {
          castMap.set(k, {
            name: cleanName,
            character: String(character || '').trim(),
            role: role || 'ACTOR',
            imageUrl: img,
            personId: personId ?? null,
          });
        }
      };

      // TVMaze provides reliable actor portrait photos & character names for TV shows
      for (const entry of tv?._embedded?.cast || []) {
        const rawImg = entry.person?.image?.medium || entry.person?.image?.original || null;
        upsertCast(entry.person?.name || '', entry.character?.name || '', 'ACTOR', proxyImgIfAllowed(rawImg));
      }

      for (const cr of jw?.credits || []) {
        const name = String(cr.name || '').trim();
        if (!name) continue;
        const role = String(cr.role || 'ACTOR').toUpperCase();
        if (role === 'DIRECTOR') directors.add(name);
        else if (role === 'WRITER' || role === 'SCREENPLAY') writers.add(name);
        else if (role === 'PRODUCER' || role === 'EXECUTIVE_PRODUCER') producers.add(name);
        else upsertCast(name, cr.characterName || '', role, null, cr.personId);
      }

      for (const d of cm?.director || []) if (d) directors.add(String(d).trim());
      for (const w of cm?.writer || []) if (w) writers.add(String(w).trim());
      for (const cName of cm?.cast || []) if (cName) upsertCast(cName, '', 'ACTOR', null);

      const seenCrew = new Set<string>();
      for (const cr of tv?._embedded?.crew || []) {
        const n = String(cr.person?.name || '').trim();
        const role = String(cr.type || '').trim();
        if (!n || !role) continue;
        if (/director/i.test(role)) directors.add(n);
        else if (/writer|creator/i.test(role)) writers.add(n);
        else if (/producer/i.test(role)) producers.add(n);
        const ck = `${n.toLowerCase()}|${role.toLowerCase()}`;
        if (!seenCrew.has(ck) && crewOut.length < 18) {
          seenCrew.add(ck);
          crewOut.push({ name: n, role });
        }
      }

      const castList = [...castMap.values()].slice(0, 36);
      const missingPortraits = castList.filter(x => !x.imageUrl).slice(0, 22).map(x => x.name);
      if (missingPortraits.length) {
        const wikiImgs = await fetchWikiPortraits(missingPortraits);
        for (const member of castList) {
          if (!member.imageUrl) {
            const raw = wikiImgs.get(member.name.toLowerCase());
            if (raw) member.imageUrl = proxyImgIfAllowed(raw);
          }
        }
      }

      const trailers: { title: string; youtubeId: string; thumbUrl: string }[] = [];
      const seenYt = new Set<string>();
      for (const clip of jw?.clips || []) {
        if (String(clip.provider || '').toUpperCase() === 'YOUTUBE' && clip.externalId && !seenYt.has(clip.externalId)) {
          seenYt.add(clip.externalId);
          trailers.push({
            title: clip.name || 'Trailer',
            youtubeId: clip.externalId,
            thumbUrl: `/proxy/image?url=${encodeURIComponent(`https://img.youtube.com/vi/${clip.externalId}/hqdefault.jpg`)}`,
          });
        }
      }
      for (const tr of cm?.trailers || []) {
        if (tr.source && !seenYt.has(tr.source)) {
          seenYt.add(tr.source);
          trailers.push({
            title: tr.type || 'Trailer',
            youtubeId: tr.source,
            thumbUrl: `/proxy/image?url=${encodeURIComponent(`https://img.youtube.com/vi/${tr.source}/hqdefault.jpg`)}`,
          });
        }
      }

      const countries = [
        ...(Array.isArray(jw?.productionCountries) ? jw!.productionCountries! : []),
        ...(cm?.country ? cm.country.split(',').map(s => s.trim()) : []),
      ];

      const built: RichMetaPayload = {
        jwId,
        imdbId,
        type,
        originalTitle: jw?.originalTitle || null,
        awards: cm?.awards || null,
        directors: [...directors].slice(0, 8),
        writers: [...writers].slice(0, 8),
        producers: [...producers].slice(0, 8),
        countries: [...new Set(countries.filter(Boolean))].slice(0, 6),
        network: tv?.network?.name || tv?.webChannel?.name || null,
        status: tv?.status || null,
        released: cm?.released ? cm.released.slice(0, 10) : null,
        logo: proxyImgIfAllowed(cm?.logo || null),
        trailers: trailers.slice(0, 6),
        cast: castList,
        crew: crewOut,
      };
      if (richMetaCache.size > 200) {
        const oldest = richMetaCache.keys().next().value;
        if (oldest) richMetaCache.delete(oldest);
      }
      richMetaCache.set(key, { data: built, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
      return built;
    });
    return success(c, data);
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Rich metadata lookup failed', 502);
  }
});

app.get('/api/v2/cinema/person', async c => {
  const name = (c.req.query('name') || '').trim();
  if (!name) return fail(c, 'name is required', 400);
  const k = name.toLowerCase();
  const hit = personCache.get(k);
  if (hit && hit.expiresAt > Date.now()) return success(c, hit.data);
  try {
    const slug = encodeURIComponent(name.replace(/\s+/g, '_'));
    const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
      headers: { 'User-Agent': WIKI_UA },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return success(c, { name, bio: '', description: '', imageUrl: null, wikiUrl: null });
    const j = (await r.json()) as {
      title?: string;
      description?: string;
      extract?: string;
      thumbnail?: { source?: string };
      content_urls?: { desktop?: { page?: string } };
    };
    const data = {
      name: j.title || name,
      description: j.description || '',
      bio: j.extract || '',
      imageUrl: proxyImgIfAllowed(j.thumbnail?.source || null),
      wikiUrl: j.content_urls?.desktop?.page || null,
    };
    if (personCache.size > 300) {
      const oldest = personCache.keys().next().value;
      if (oldest) personCache.delete(oldest);
    }
    personCache.set(k, { data, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    return success(c, data);
  } catch {
    return success(c, { name, bio: '', description: '', imageUrl: null, wikiUrl: null });
  }
});

app.get('/api/v2/cinema/play', async c => {
  const type = (c.req.query('type') || 'movie').toLowerCase() === 'tv' ? 'tv' : 'movie';
  const tmdbId = (c.req.query('tmdbId') || '').trim();
  if (!tmdbId || !/^\d+$/.test(tmdbId)) return fail(c, 'Valid numeric tmdbId is required', 400);
  const s = Math.max(1, Number(c.req.query('s')) || 1);
  const e = Math.max(1, Number(c.req.query('e')) || 1);
  const prefQ = c.req.query('q') || '720';
  const cdnFlag = (c.req.query('cf') || '').trim();
  const cacheKey = `${type}:${tmdbId}:${type === 'tv' ? `${s}:${e}` : 'm'}:${cdnFlag || 'def'}`;

  const hit = cinemaPlayCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return maybeCompressedResponse(c, JSON.stringify({ success: true, data: hit.data }), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Cache': 'HIT',
    });
  }

  try {
    const data = await singleflight(`cinema:${cacheKey}`, async () => {
      const again = cinemaPlayCache.get(cacheKey);
      if (again && again.expiresAt > Date.now()) return again.data;
      const built = await extractCinemaPlay({ type, tmdbId, s, e, prefQ, cdnFlag });
      if (cinemaPlayCache.size > 200) {
        const oldest = cinemaPlayCache.keys().next().value;
        if (oldest) cinemaPlayCache.delete(oldest);
      }
      cinemaPlayCache.set(cacheKey, { data: built, expiresAt: Date.now() + 8 * 60 * 1000 });
      return built;
    });
    return maybeCompressedResponse(c, JSON.stringify({ success: true, data }), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Cache': 'MISS',
    });
  } catch (err) {
    return fail(c, err instanceof Error ? err.message : 'Cinema stream lookup failed', 502);
  }
});

app.route('/api/v2', hiAnimeRoutes);

app.get('/favicon.ico', c => c.body(null, 204));

app.onError((err, c) => {
  if (err instanceof AppError) {
    return fail(c, err.message, err.statusCode, err.details);
  }
  console.error('[server error]', err);
  return fail(c, 'Internal server error', 500);
});

app.get('*', async c => {
  const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
  const safePath = normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) return c.text('Forbidden', 403);
  try {
    const content = await readFile(fullPath);
    const ext = extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const headers: Record<string, string> = { 'Content-Type': mime };
    if (ext === '.html' || ext === '.js' || ext === '.css') {
      headers['Cache-Control'] = 'no-cache';
    }
    return c.body(content, 200, headers);
  } catch {
    if (extname(reqPath) === '') {
      const indexHtml = await readFile(join(PUBLIC_DIR, 'index.html'));
      return c.body(indexHtml, 200, { 'Content-Type': 'text/html; charset=utf-8' });
    }
    return c.text('Not Found', 404);
  }
});

async function warmStartupCaches() {
  const base = `http://127.0.0.1:${PORT}`;
  const warmGet = (path: string) =>
    app.request(new Request(`${base}${path}`)).then(r => r.text()).catch(() => {});

  // 1. Pre-warm AJAX session + primary Home shelves + JustWatch popular/providers in parallel
  await Promise.allSettled([
    getSession().catch(() => {}),
    warmGet('/api/v2/home'),
    warmGet('/api/v2/genres'),
    warmGet('/api/v2/schedules'),
    warmGet('/api/v2/animes/movie?page=1'),
    warmGet('/api/v2/news?page=1'),
    warmGet('/api/v2/jw/popular?country=US&type=ALL&count=20'),
    warmGet('/api/v2/jw/providers?country=US'),
  ]);

  // 2. Pre-warm active profile's top Continue Watching episode (including RAM playlists + CDN edge seg0)
  const active = store.profiles.find(p => p.id === store.activeProfileId) || store.profiles[0];
  const recent = Object.values(active?.progress || {}).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (recent?.animeId && recent?.episodeId) {
    const q = encodeURIComponent(active?.settings?.defaultQuality || '720');
    const t = Math.floor(recent.currentTime || 0);
    await Promise.allSettled([
      warmGet(`/api/v2/anime/${encodeURIComponent(recent.animeId)}`),
      warmGet(`/api/v2/episodes/${encodeURIComponent(recent.animeId)}`),
      warmGet(`/api/v2/play/${encodeURIComponent(recent.episodeId)}?type=${recent.audioType}&q=${q}&t=${t}&warm=1`),
    ]);
  }
}

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, info => {
  console.log(`KomaDeck running at http://127.0.0.1:${info.port}`);
  setTimeout(() => void warmStartupCaches(), 120);
});
