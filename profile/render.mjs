import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'profile', 'config.json');
const dataPath = path.join(rootDir, 'profile', 'data', 'github.json');
const cardsDir = path.join(rootDir, 'profile', 'cards');
const readmePath = path.join(rootDir, 'README.md');

const font400Path = path.join(
  rootDir,
  'node_modules',
  '@fontsource',
  'jetbrains-mono',
  'files',
  'jetbrains-mono-latin-400-normal.woff2'
);
const font700Path = path.join(
  rootDir,
  'node_modules',
  '@fontsource',
  'jetbrains-mono',
  'files',
  'jetbrains-mono-latin-700-normal.woff2'
);

const FONT_STACK = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

// ---------------------------------------------------------------------------
// Helpers: escaping, hashing, deterministic PRNG, wrapping
// ---------------------------------------------------------------------------
function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortHash(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex').slice(0, 7);
}

function createRng(seedStr) {
  const hash = crypto.createHash('sha256').update(seedStr).digest();
  let state = hash.readUInt32LE(0) || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function wrapText(text, maxChars = 56, maxLines = 2) {
  const words = String(text).trim().split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maxChars) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const remaining = words.slice(usedWords).join(' ');
  if (lines.length < maxLines && remaining) {
    if (remaining.length > maxChars) {
      lines.push(remaining.slice(0, Math.max(1, maxChars - 3)).trimEnd() + '...');
    } else {
      lines.push(remaining);
    }
  }
  return lines.slice(0, maxLines);
}

function formatDateShort(iso) {
  if (!iso) return 'n/a';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || !m || !d) return iso;
  return `${months[m - 1]} ${d}`;
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

// ---------------------------------------------------------------------------
// Icons: simple-icons lookup + crisp line icon fallbacks (24x24 viewBox)
// ---------------------------------------------------------------------------
const CUSTOM_ICONS = {
  playwright: {
    type: 'stroke',
    markup:
      '<path d="M4 6.5c0-.8.7-1.5 1.5-1.4 3.1.4 6.1-.4 7-.9.6-.3 1.5.2 1.5 1v6.2c0 3.7-2.2 6.8-5 7.4-2.8-.6-5-3.7-5-7.4V6.5z" />' +
      '<path d="M12.2 5.2c1.1-.4 3.4-1.3 6.3-1.8.8-.1 1.5.5 1.5 1.3v5.4c0 3.4-1.9 6.2-4.5 6.9" />' +
      '<path d="M7.1 10.2h1.2M10.2 10.2h1.2M7.2 13.7c1.1 1.1 2.9 1.1 4 0" />',
  },
  docs: {
    type: 'stroke',
    markup:
      '<path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v18H7.5A2.5 2.5 0 0 0 5 22V4.5z" />' +
      '<path d="M5 20a2 2 0 0 1 2-2h12" />' +
      '<path d="M9 7.5h6M9 11.5h6M9 15.5h3.5" />',
  },
  linkedin: {
    type: 'stroke',
    markup:
      '<rect x="3" y="3" width="18" height="18" rx="3.5" />' +
      '<path d="M8 11v5.5M8 8.2v.1M12 16.5v-3.2a2.2 2.2 0 0 1 4.4 0v3.2M12 11v5.5" />',
  },
  mail: {
    type: 'stroke',
    markup:
      '<rect x="3" y="5" width="18" height="14" rx="2.5" />' +
      '<path d="M3.5 6.5L12 13l8.5-6.5" />',
  },
  fallback: {
    type: 'stroke',
    markup: '<rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8.5 12h7M12 8.5v7" />',
  },
};

const iconIndex = new Map();
for (const [key, val] of Object.entries(simpleIcons)) {
  if (key.startsWith('si') && val && typeof val === 'object' && val.slug && val.path) {
    iconIndex.set(val.slug.toLowerCase(), val);
  }
}

function getIconMarkup(slug, color, size = 24, x = 0, y = 0) {
  const key = String(slug || '').toLowerCase();
  const si = iconIndex.get(key);
  if (si) {
    const scale = (size / 24).toFixed(4);
    return `<g transform="translate(${x}, ${y}) scale(${scale})"><path d="${si.path}" fill="${color}" /></g>`;
  }
  const custom = CUSTOM_ICONS[key] || CUSTOM_ICONS.fallback;
  const scale = (size / 24).toFixed(4);
  return `<g transform="translate(${x}, ${y}) scale(${scale})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${custom.markup}</g>`;
}

// ---------------------------------------------------------------------------
// 5x7 Pixel Font (A-Z, 0-9, -, _, ., space)
// ---------------------------------------------------------------------------
const PIXEL_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

// ---------------------------------------------------------------------------
// Avatar 40x40 processor using sharp (flood-filled background + shade flip)
// ---------------------------------------------------------------------------
async function buildAvatarGrid(avatarConfig) {
  const avatarFile = path.join(rootDir, avatarConfig.path || 'profile/avatar.jpg');
  const size = 40;
  let pipeline = sharp(avatarFile);
  const meta = await pipeline.metadata();

  if (avatarConfig.crop) {
    const { left, top, width, height } = avatarConfig.crop;
    const clampedLeft = Math.max(0, Math.min(left, (meta.width || width) - 1));
    const clampedTop = Math.max(0, Math.min(top, (meta.height || height) - 1));
    const clampedWidth = Math.min(width, (meta.width || width) - clampedLeft);
    const clampedHeight = Math.min(height, (meta.height || height) - clampedTop);
    pipeline = pipeline.extract({
      left: clampedLeft,
      top: clampedTop,
      width: clampedWidth,
      height: clampedHeight,
    });
  }

  const raw = await pipeline
    .resize(size, size, { fit: 'cover', position: 'centre' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = raw.info.channels;
  const rgb = raw.data;
  const pixels = new Uint8Array(size * size);
  const sats = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const r = rgb[i * ch];
    const g = rgb[i * ch + 1];
    const b = rgb[i * ch + 2];
    pixels[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    sats[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const isBg = new Uint8Array(size * size);

  // Measure corner average to detect light vs dark background.
  const corners = [0, size - 1, 2 * size, 3 * size - 1];
  const cornerAvg = corners.reduce((acc, idx) => acc + pixels[idx], 0) / corners.length;
  const lightBg = cornerAvg >= 128;
  const threshold = avatarConfig.bgThreshold ?? (lightBg ? 150 : 85);
  const shadowThreshold = avatarConfig.bgShadowThreshold ?? (lightBg ? 74 : 40);
  const maxBgSat = avatarConfig.bgMaxSat ?? 14;

  // Flood-fill plain background (including neutral low-saturation wall shadows) from top, left, and right edges.
  const queue = [];
  const push = (x, y) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const i = y * size + x;
    if (isBg[i]) return;
    const v = pixels[i];
    const s = sats[i];
    const match = lightBg
      ? (v >= threshold && s <= 24) || (v >= shadowThreshold && s <= maxBgSat)
      : v <= threshold && s <= 24;
    if (match) {
      isBg[i] = 1;
      queue.push(i);
    }
  };

  for (let x = 0; x < size; x++) push(x, 0);
  for (let y = 0; y < size; y++) {
    push(0, y);
    push(size - 1, y);
  }

  while (queue.length > 0) {
    const cur = queue.shift();
    const x = cur % size;
    const y = Math.floor(cur / size);
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }

  // Compute percentile range over foreground pixels for crisp facial contrast.
  const fgValues = [];
  for (let i = 0; i < size * size; i++) {
    if (!isBg[i]) fgValues.push(pixels[i]);
  }
  fgValues.sort((a, b) => a - b);
  const lo = fgValues.length ? fgValues[Math.floor(fgValues.length * 0.04)] : 0;
  const hi = fgValues.length ? fgValues[Math.floor(fgValues.length * 0.96)] : 255;
  const span = Math.max(20, hi - lo);

  // Store 0 for background, 1..6 for subject shades (light-mode polarity: 6 = darkest).
  // Dark mode flips 1..6 so bright face/skin glows brightly against the dark card.
  const lightGrid = new Uint8Array(size * size);
  const darkGrid = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    if (isBg[i]) {
      lightGrid[i] = 0;
      darkGrid[i] = 0;
    } else {
      const norm = Math.max(0, Math.min(1, (pixels[i] - lo) / span));
      const darkLevel = Math.max(1, Math.min(6, 1 + Math.round(norm * 5)));
      const lightLevel = 7 - darkLevel;
      lightGrid[i] = lightLevel;
      darkGrid[i] = darkLevel;
    }
  }

  return { size, lightGrid, darkGrid };
}

// ---------------------------------------------------------------------------
// Deterministic Sample Data (used ONLY when profile/data/github.json is absent)
// ---------------------------------------------------------------------------
function buildSampleData(username) {
  const rng = createRng(`sample-calendar-${username}-2026`);
  const calendar = [];
  const end = new Date('2026-12-30T00:00:00Z');
  const totalDays = 364;
  const start = new Date(end.getTime() - (totalDays - 1) * 86400000);

  // Inject a clear 21-day longest streak (days 210..230) and a 6-day current streak (last 6 days).
  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(start.getTime() + i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const dow = dt.getUTCDay();
    const isLongest = i >= 210 && i <= 230;
    const isCurrent = i >= totalDays - 6;
    const isBreak = i === totalDays - 7 || i === 209 || i === 231;

    let count = 0;
    if (isBreak) {
      count = 0;
    } else if (isLongest) {
      count = 3 + Math.floor(rng() * 9);
    } else if (isCurrent) {
      count = 2 + Math.floor(rng() * 6);
    } else {
      const chance = dow === 0 || dow === 6 ? 0.42 : 0.68;
      if (rng() < chance) {
        count = 1 + Math.floor(rng() * 7);
      }
    }

    const level =
      count === 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : count <= 7 ? 3 : 4;
    calendar.push({ date: iso, count, level });
  }

  let longest = { length: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  let totalContributions = 0;
  for (const day of calendar) {
    totalContributions += day.count;
    if (day.count > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest.length) {
        longest = { length: run, start: runStart, end: day.date };
      }
    } else {
      run = 0;
      runStart = null;
    }
  }

  const current = {
    length: 6,
    start: calendar[totalDays - 6].date,
    end: calendar[totalDays - 1].date,
  };

  return {
    isSample: true,
    username,
    stats: {
      commits: 428,
      prs: 38,
      issues: 24,
      stars: 12,
      repos: 14,
      followers: 18,
    },
    languages: [
      { name: 'Python', bytes: 48000 },
      { name: 'TypeScript', bytes: 22000 },
      { name: 'JavaScript', bytes: 14000 },
      { name: 'Ruby', bytes: 7000 },
      { name: 'Shell', bytes: 5000 },
      { name: 'HTML', bytes: 4000 },
    ],
    totalContributions,
    currentStreak: current,
    longestStreak: longest,
    calendar,
  };
}

// ---------------------------------------------------------------------------
// Language percentage distribution summing to exactly 100 squares
// ---------------------------------------------------------------------------
function computeLanguageShares(languages, palette) {
  const safe = (languages || []).filter((l) => l && l.bytes > 0);
  if (!safe.length) {
    return [{ name: 'No data', pct: 100, color: palette[0] }];
  }

  const totalAll = safe.reduce((acc, l) => acc + l.bytes, 0);
  const maxSlices = 5;
  const kept = [];
  let otherBytes = 0;

  for (const lang of safe) {
    const sharePct = (lang.bytes / totalAll) * 100;
    if (kept.length < maxSlices && sharePct >= 0.5) {
      kept.push({ name: lang.name, bytes: lang.bytes });
    } else {
      otherBytes += lang.bytes;
    }
  }

  const slices = [...kept];
  if (otherBytes > 0) {
    slices.push({ name: 'Other', bytes: otherBytes });
  }
  if (!slices.length) {
    slices.push({ name: safe[0].name, bytes: safe[0].bytes });
  }

  const roundTo100 = (items) => {
    const sumBytes = items.reduce((acc, s) => acc + s.bytes, 0);
    const raw = items.map((s, idx) => {
      const exact = (s.bytes / sumBytes) * 100;
      return { idx, name: s.name, bytes: s.bytes, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
    });
    let remaining = 100 - raw.reduce((acc, r) => acc + r.floor, 0);
    const sortedByRem = [...raw].sort((a, b) => b.rem - a.rem || a.idx - b.idx);
    for (let i = 0; i < sortedByRem.length && remaining > 0; i++) {
      sortedByRem[i].floor += 1;
      remaining -= 1;
    }
    return raw;
  };

  let rounded = roundTo100(slices);
  // Roll any edge-case 0% slice into Other and re-normalize so every row is >= 1%.
  if (rounded.some((r) => r.floor === 0)) {
    const nonZero = [];
    let droppedBytes = 0;
    for (const r of rounded) {
      if (r.floor === 0 || r.name === 'Other') {
        droppedBytes += r.bytes;
      } else {
        nonZero.push({ name: r.name, bytes: r.bytes });
      }
    }
    if (droppedBytes > 0 && nonZero.length > 0) {
      const recomputed = roundTo100([...nonZero, { name: 'Other', bytes: droppedBytes }]);
      rounded = recomputed.filter((r) => r.floor > 0);
      const diff = 100 - rounded.reduce((acc, r) => acc + r.floor, 0);
      if (diff !== 0 && rounded.length > 0) {
        rounded[0].floor += diff;
      }
    } else {
      rounded = rounded.filter((r) => r.floor > 0);
      const diff = 100 - rounded.reduce((acc, r) => acc + r.floor, 0);
      if (diff !== 0 && rounded.length > 0) {
        rounded[0].floor += diff;
      }
    }
  }

  return rounded.map((r, idx) => ({
    name: r.name,
    pct: r.floor,
    color: palette[idx % palette.length],
  }));
}

// ---------------------------------------------------------------------------
// Font Subsetting & SVG Wrapper
// ---------------------------------------------------------------------------
const fontCache = {
  regular: null,
  bold: null,
};

async function loadFonts() {
  fontCache.regular = await readFile(font400Path);
  fontCache.bold = await readFile(font700Path);
}

async function buildFontFaceCss(textCorpus) {
  const uniqueChars = [...new Set((' ' + textCorpus).split(''))].sort().join('');
  const [sub400, sub700] = await Promise.all([
    subsetFont(fontCache.regular, uniqueChars, { targetFormat: 'woff2' }),
    subsetFont(fontCache.bold, uniqueChars, { targetFormat: 'woff2' }),
  ]);
  const b400 = Buffer.from(sub400).toString('base64');
  const b700 = Buffer.from(sub700).toString('base64');
  return (
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400;font-display:block;src:url(data:font/woff2;base64,${b400}) format('woff2');}` +
    `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;font-display:block;src:url(data:font/woff2;base64,${b700}) format('woff2');}`
  );
}

async function wrapSvg({ width, height, title, textCorpus, extraCss, body, defs = '', theme }) {
  const fontCss = await buildFontFaceCss(textCorpus);
  const baseCss =
    `${fontCss}` +
    `text{font-family:${FONT_STACK};}` +
    `@media (prefers-reduced-motion: reduce){*{animation:none !important;transition:none !important;}}` +
    `${extraCss}`;

  const topGradId = `syn-top-${width}x${height}`;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">`,
    `<title>${esc(title)}</title>`,
    `<defs>`,
    `<linearGradient id="${topGradId}" x1="0%" y1="0%" x2="100%" y2="0%">`,
    `<stop offset="0%" stop-color="${theme.accent}"/>`,
    `<stop offset="52%" stop-color="${theme.accentBlue}"/>`,
    `<stop offset="100%" stop-color="${theme.accentViolet}"/>`,
    `</linearGradient>`,
    defs,
    `</defs>`,
    `<style>${baseCss}</style>`,
    `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="16" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>`,
    `<clipPath id="card-clip-${width}x${height}"><rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="15"/></clipPath>`,
    `<rect x="1.5" y="1.5" width="${width - 3}" height="3" fill="url(#${topGradId})" clip-path="url(#card-clip-${width}x${height})" opacity="0.9"/>`,
    body,
    `</svg>`,
  ].join('\n');
}

function sampleBadgeSvg(x, y, theme) {
  return (
    `<g transform="translate(${x}, ${y})">` +
    `<rect x="0" y="0" width="94" height="22" rx="11" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
    `<circle cx="12" cy="11" r="3" fill="${theme.warning}"/>` +
    `<text x="21" y="15" font-size="10" font-weight="700" fill="${theme.secondary}">Sample data</text>` +
    `</g>`
  );
}

// ---------------------------------------------------------------------------
// Card 1: Header (1280 x 420)
// ---------------------------------------------------------------------------
async function renderHeader(config, avatar, mode, theme) {
  const width = 1280;
  const height = 420;
  const grid = mode === 'dark' ? avatar.darkGrid : avatar.lightGrid;
  const size = avatar.size;
  const pitch = 8;
  const sq = 6.4;
  const frameX = 42;
  const frameY = 42;
  const frameSize = 336;
  const gridStartX = frameX + 8;
  const gridStartY = frameY + 8;

  // Group avatar cells into 10 diagonal wave buckets for clean CSS animation.
  const avatarRects = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const shade = grid[row * size + col];
      const fill = theme.avatarShades[shade];
      const wave = Math.floor(((row + col) / ((size - 1) * 2)) * 10);
      const x = gridStartX + col * pitch;
      const y = gridStartY + row * pitch;
      if (shade === 0) {
        avatarRects.push(
          `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="1.4" fill="${fill}" opacity="0.55"/>`
        );
      } else {
        avatarRects.push(
          `<rect class="av-w av-w-${wave}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="1.4" fill="${fill}"/>`
        );
      }
    }
  }

  // Pixel matrix for shortName (5x7 per char, 1-col gap, padded to 53x13).
  const word = String(config.shortName || config.username).toUpperCase().slice(0, 8);
  const wordCols = word.length * 5 + Math.max(0, word.length - 1);
  const cols = Math.max(53, wordCols + 4);
  const rows = 13;
  const startCol = Math.floor((cols - wordCols) / 2);
  const startRow = 3;
  const activeSet = new Map();

  for (let ci = 0; ci < word.length; ci++) {
    const glyph = PIXEL_FONT[word[ci]] || PIXEL_FONT[' '];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === '1') {
          activeSet.set(`${startRow + r},${startCol + ci * 6 + c}`, ci);
        }
      }
    }
  }

  const rng = createRng(`header-noise-${config.username}-${mode}`);
  const pxX = 422;
  const pxY = 96;
  const pxPitch = Math.floor(810 / cols);
  const pxGap = 2.6;
  const pxSize = +(pxPitch - pxGap).toFixed(1);
  const pxW = +(cols * pxPitch - pxGap).toFixed(1);
  const pxH = +(rows * pxPitch - pxGap).toFixed(1);

  const pixelRects = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = pxX + c * pxPitch;
      const y = pxY + r * pxPitch;
      const key = `${r},${c}`;
      if (activeSet.has(key)) {
        // Color cleanly by character so no letter splits mid-stroke.
        const charIdx = activeSet.get(key);
        const fill =
          charIdx < word.length - 2
            ? theme.accent
            : charIdx === word.length - 2
              ? theme.accentBlue
              : theme.accentViolet;
        const colBucket = Math.min(9, Math.floor(((c - startCol) / Math.max(1, wordCols)) * 10));
        pixelRects.push(
          `<rect x="${x}" y="${y}" width="${pxSize}" height="${pxSize}" rx="2.6" fill="${theme.squares[0]}" opacity="0.55"/>` +
            `<rect class="px-on px-b-${Math.max(0, colBucket)}" x="${x}" y="${y}" width="${pxSize}" height="${pxSize}" rx="2.6" fill="${fill}"/>`
        );
      } else {
        const noiseRoll = rng();
        const noiseShade = noiseRoll > 0.82 ? 2 : noiseRoll > 0.56 ? 1 : 0;
        const noiseBucket = Math.floor(rng() * 6);
        pixelRects.push(
          `<rect class="px-bg px-n-${noiseBucket} px-l-${noiseShade}" x="${x}" y="${y}" width="${pxSize}" height="${pxSize}" rx="2.6" fill="${theme.squares[0]}"/>`
        );
      }
    }
  }

  const eyebrow = `${config.theme.name.toUpperCase()}  ·  @${config.username}`;
  const roleText = config.role;
  const metaText = `${config.location}  ·  github.com/${config.username}  ·  Daily sync`;
  const badgeText = '40x40 GRID  ·  SVG + CSS';

  const waveCss = Array.from({ length: 10 }, (_, i) => {
    const startPct = (i * 1.1).toFixed(1);
    const donePct = (i * 1.1 + 6).toFixed(1);
    return (
      `@keyframes avPop${i}{0%,${startPct}%{opacity:.14;transform:scale(.68)}` +
      `${donePct}%,84%{opacity:1;transform:scale(1)}` +
      `91%,95%{opacity:.12;transform:scale(.7)}100%{opacity:1;transform:scale(1)}}` +
      `.av-w-${i}{animation:avPop${i} 12s cubic-bezier(.2,.8,.2,1) infinite;}`
    );
  }).join('');

  const wordCss = Array.from({ length: 10 }, (_, i) => {
    const s = (8 + i * 1.1).toFixed(1);
    const e = (Number(s) + 4.5).toFixed(1);
    return (
      `@keyframes pxOn${i}{0%,${s}%{opacity:0;transform:scale(.55)}` +
      `${e}%,84%{opacity:1;transform:scale(1)}` +
      `91%,95%{opacity:0;transform:scale(.55)}100%{opacity:1;transform:scale(1)}}` +
      `.px-b-${i}{animation:pxOn${i} 12s ease-out infinite;}`
    );
  }).join('');

  const noiseCss = Array.from({ length: 6 }, (_, i) => {
    return (
      `@keyframes pxNoise${i}-1{0%,7%{fill:${theme.squares[1]};opacity:.9}14%,84%{fill:${theme.squares[0]};opacity:.55}92%,97%{fill:${theme.squares[1]};opacity:.85}100%{fill:${theme.squares[0]};opacity:.55}}` +
      `@keyframes pxNoise${i}-2{0%,6%{fill:${theme.squares[2]};opacity:.95}13%,84%{fill:${theme.squares[0]};opacity:.55}91%,96%{fill:${theme.squares[2]};opacity:.9}100%{fill:${theme.squares[0]};opacity:.55}}` +
      `.px-n-${i}.px-l-1{animation:pxNoise${i}-1 12s ease-in-out ${(i * 0.12).toFixed(2)}s infinite;}` +
      `.px-n-${i}.px-l-2{animation:pxNoise${i}-2 12s ease-in-out ${(i * 0.14).toFixed(2)}s infinite;}`
    );
  }).join('');

  const extraCss =
    `.av-w,.px-on,.px-bg{transform-box:fill-box;transform-origin:center;}` +
    `.px-bg{opacity:.55;}` +
    `.shimmer{opacity:0;}` +
    `@media (prefers-reduced-motion: no-preference){` +
    waveCss +
    wordCss +
    noiseCss +
    `@keyframes sweep{0%,22%{transform:translateX(-180px);opacity:0}26%{opacity:.55}38%{transform:translateX(${pxW + 180}px);opacity:0}100%{transform:translateX(${pxW + 180}px);opacity:0}}` +
    `.shimmer{animation:sweep 12s ease-in-out infinite;}` +
    `@keyframes pulseDot{0%,100%{opacity:1}50%{opacity:.45}}` +
    `.pulse-dot{animation:pulseDot 3s ease-in-out infinite;}` +
    `}`;

  const defs =
    `<clipPath id="px-clip"><rect x="${pxX}" y="${pxY}" width="${pxW}" height="${pxH}" rx="8"/></clipPath>` +
    `<linearGradient id="sweep-grad" x1="0%" y1="0%" x2="100%" y2="0%">` +
    `<stop offset="0%" stop-color="${theme.accent}" stop-opacity="0"/>` +
    `<stop offset="50%" stop-color="#FFFFFF" stop-opacity="${mode === 'dark' ? '0.45' : '0.65'}"/>` +
    `<stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>` +
    `</linearGradient>` +
    `<linearGradient id="name-bg" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${theme.accent}" stop-opacity="${mode === 'dark' ? '0.07' : '0.08'}"/>` +
    `<stop offset="100%" stop-color="${theme.accentViolet}" stop-opacity="${mode === 'dark' ? '0.06' : '0.05'}"/>` +
    `</linearGradient>`;

  const body =
    `<rect x="${frameX}" y="${frameY}" width="${frameSize}" height="${frameSize}" rx="14" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
    avatarRects.join('') +
    `<circle class="pulse-dot" cx="426" cy="64" r="4.5" fill="${theme.accent}"/>` +
    `<text x="440" y="69" font-size="12" font-weight="700" letter-spacing="1.2" fill="${theme.secondary}">${esc(eyebrow)}</text>` +
    `<rect x="${pxX - 10}" y="${pxY - 10}" width="${pxW + 20}" height="${pxH + 20}" rx="11" fill="url(#name-bg)" stroke="${theme.border}" stroke-width="1" opacity="0.8"/>` +
    pixelRects.join('') +
    `<g clip-path="url(#px-clip)"><rect class="shimmer" x="${pxX}" y="${pxY}" width="120" height="${pxH}" fill="url(#sweep-grad)" transform="skewX(-18)"/></g>` +
    `<text x="418" y="330" font-size="28" font-weight="700" fill="${theme.accent}">//</text>` +
    `<text x="462" y="330" font-size="28" font-weight="700" fill="${theme.text}">${esc(roleText)}</text>` +
    `<g transform="translate(418, 352) scale(0.7)" fill="none" stroke="${theme.accentBlue}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>` +
    `</g>` +
    `<text x="440" y="365" font-size="13" fill="${theme.secondary}">${esc(metaText)}</text>` +
    `<text x="1226" y="365" text-anchor="end" font-size="10" font-weight="700" letter-spacing="0.8" fill="${theme.secondary}" opacity="0.78">${esc(badgeText)}</text>`;

  return wrapSvg({
    width,
    height,
    title: `${config.username} — ${config.role}`,
    textCorpus: `${eyebrow}${roleText}//${metaText}${badgeText}`,
    extraCss,
    body,
    defs,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 2: About — git log --graph (1280 x 265)
// ---------------------------------------------------------------------------
async function renderAbout(config, mode, theme) {
  const width = 1280;
  const height = 265;
  const entries = (config.about || []).slice(0, 4);
  const cmdTitle = '$ git log --graph --oneline -n 4';
  const branchTag = 'HEAD -> main';

  const rowYs = [96, 140, 184, 228];
  const lineStartY = rowYs[0];
  const lineEndY = rowYs[entries.length - 1] ?? rowYs[0];
  const lineLen = Math.max(1, lineEndY - lineStartY);

  const rowsMarkup = entries.map((entry, idx) => {
    const y = rowYs[idx];
    const hash = shortHash(`${idx}:${entry.date}:${entry.message}`);
    const isHead = idx === 0;
    const msgX = isHead ? 284 : 158;
    const maxMsgChars = isHead ? 78 : 92;
    const msg =
      entry.message.length > maxMsgChars
        ? entry.message.slice(0, maxMsgChars - 3).trimEnd() + '...'
        : entry.message;

    return (
      `<g class="log-row log-r-${idx}">` +
      (isHead
        ? `<circle cx="52" cy="${y - 4}" r="10" fill="${theme.accent}" opacity="0.18"/>`
        : '') +
      `<circle cx="52" cy="${y - 4}" r="5" fill="${isHead ? theme.accent : theme.card}" stroke="${isHead ? theme.accent : theme.accentBlue}" stroke-width="2.2"/>` +
      `<text x="80" y="${y}" font-size="13" font-weight="700" fill="${theme.accentBlue}">${esc(hash)}</text>` +
      (isHead
        ? `<rect x="152" y="${y - 16}" width="120" height="22" rx="11" fill="${theme.cardElevated}" stroke="${theme.accent}" stroke-width="1"/>` +
          `<text x="212" y="${y - 1}" text-anchor="middle" font-size="11" font-weight="700" fill="${theme.accent}">${esc(branchTag)}</text>`
        : '') +
      `<text x="${msgX}" y="${y}" font-size="14" fill="${theme.text}">${esc(msg)}</text>` +
      `<text x="1234" y="${y}" text-anchor="end" font-size="12" fill="${theme.secondary}">${esc(entry.date)}</text>` +
      `</g>`
    );
  });

  const rowCss = entries
    .map((_, i) => {
      const s = (4 + i * 3.8).toFixed(1);
      const e = (4 + i * 3.8 + 4.5).toFixed(1);
      return (
        `@keyframes logIn${i}{0%,${s}%{opacity:0;transform:translateX(-12px)}${e}%,84%{opacity:1;transform:translateX(0)}91%,95%{opacity:0;transform:translateX(-8px)}100%{opacity:1;transform:translateX(0)}}` +
        `.log-r-${i}{animation:logIn${i} 12s ease-out infinite;}`
      );
    })
    .join('');

  const extraCss =
    `@media (prefers-reduced-motion: no-preference){` +
    `@keyframes drawLine{0%,2%{stroke-dashoffset:${lineLen}}20%,84%{stroke-dashoffset:0}91%,95%{stroke-dashoffset:${lineLen}}100%{stroke-dashoffset:0}}` +
    `.git-line{stroke-dasharray:${lineLen};stroke-dashoffset:0;animation:drawLine 12s ease-out infinite;}` +
    rowCss +
    `}`;

  const body =
    `<circle cx="38" cy="34" r="4.5" fill="${theme.accent}"/>` +
    `<circle cx="54" cy="34" r="4.5" fill="${theme.accentBlue}"/>` +
    `<circle cx="70" cy="34" r="4.5" fill="${theme.accentViolet}"/>` +
    `<text x="90" y="39" font-size="13" font-weight="700" fill="${theme.secondary}">${esc(cmdTitle)}</text>` +
    `<rect x="1136" y="21" width="100" height="24" rx="12" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
    `<text x="1186" y="37" text-anchor="middle" font-size="11" font-weight="700" fill="${theme.accent}">${entries.length} commits</text>` +
    `<line x1="28" y1="58" x2="1252" y2="58" stroke="${theme.border}" stroke-width="1"/>` +
    `<line class="git-line" x1="52" y1="${lineStartY - 4}" x2="52" y2="${lineEndY - 4}" stroke="${theme.accentBlue}" stroke-width="2.2" opacity="0.75"/>` +
    rowsMarkup.join('');

  const corpus = [
    cmdTitle,
    branchTag,
    `${entries.length} commits`,
    ...entries.map((e, i) => `${shortHash(`${i}:${e.date}:${e.message}`)}${e.message}${e.date}`),
  ].join('');

  return wrapSvg({
    width,
    height,
    title: 'About TeeVee98 — git log',
    textCorpus: corpus,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 3: Stack — 2 x 8 tiles with icons (1280 x 295)
// ---------------------------------------------------------------------------
async function renderStack(config, mode, theme) {
  const width = 1280;
  const height = 295;
  const tools = (config.stack || []).slice(0, 16);
  const title = 'STACK';
  const countLabel = `${tools.length} tools`;
  const tagLine = 'AUTOMATION  ·  QA  ·  INFRA';

  const cols = 8;
  const tileW = 140;
  const tileH = 92;
  const gap = 12;
  const startX = 38;
  const startY = 74;

  const tiles = tools.map((tool, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = startX + col * (tileW + gap);
    const y = startY + row * (tileH + gap);
    const iconColor =
      i % 3 === 0 ? theme.accent : i % 3 === 1 ? theme.accentBlue : theme.accentViolet;
    return (
      `<g class="st-tile st-t-${i}">` +
      `<rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="11" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
      `<rect x="${x + 14}" y="${y}" width="${tileW - 28}" height="2" rx="1" fill="${iconColor}" opacity="0.55"/>` +
      getIconMarkup(tool.icon, iconColor, 28, x + tileW / 2 - 14, y + 20) +
      `<text x="${x + tileW / 2}" y="${y + 74}" text-anchor="middle" font-size="12" font-weight="700" fill="${theme.text}">${esc(tool.name)}</text>` +
      `</g>`
    );
  });

  const tileCss = tools
    .map((_, i) => {
      const s = (2 + i * 1.1).toFixed(1);
      const e = (2 + i * 1.1 + 4.5).toFixed(1);
      return (
        `@keyframes flip${i}{0%,${s}%{opacity:0;transform:scaleX(.2) translateY(6px)}${e}%,84%{opacity:1;transform:scaleX(1) translateY(0)}91%,95%{opacity:0;transform:scaleX(.2) translateY(-4px)}100%{opacity:1;transform:scaleX(1) translateY(0)}}` +
        `.st-t-${i}{transform-box:fill-box;transform-origin:center;animation:flip${i} 12s cubic-bezier(.2,.8,.2,1) infinite;}`
      );
    })
    .join('');

  const extraCss = `@media (prefers-reduced-motion: no-preference){${tileCss}}`;

  const body =
    `<text x="38" y="42" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${title}</text>` +
    `<rect x="108" y="25" width="84" height="22" rx="11" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
    `<text x="150" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="${theme.accent}">${esc(countLabel)}</text>` +
    `<text x="1242" y="41" text-anchor="end" font-size="11" font-weight="700" letter-spacing="1.1" fill="${theme.secondary}">${esc(tagLine)}</text>` +
    `<line x1="38" y1="56" x2="1242" y2="56" stroke="${theme.border}" stroke-width="1"/>` +
    tiles.join('');

  return wrapSvg({
    width,
    height,
    title: 'Tech Stack',
    textCorpus: `${title}${countLabel}${tagLine}${tools.map((t) => t.name).join('')}`,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 4: Stats — 5 vertical towers on log scale (630 x 320, half-width)
// ---------------------------------------------------------------------------
async function renderStats(data, mode, theme) {
  const width = 630;
  const height = 320;
  const title = 'STATS';
  const metrics = [
    { label: 'Commits', value: data.stats.commits },
    { label: 'PRs', value: data.stats.prs },
    { label: 'Issues', value: data.stats.issues },
    { label: 'Stars', value: data.stats.stars },
    { label: 'Repos', value: data.stats.repos },
  ];
  const caption = `log10 scale  ·  ${formatNumber(data.stats.followers)} followers`;

  const maxBlocks = 10;
  const blockW = 68;
  const blockH = 12;
  const blockGap = 4;
  const baselineY = 248;
  const towerPositions = [80, 198, 315, 432, 550];

  const blocksMarkup = [];
  const blockAnimations = [];

  const shadeAt = (idx, total) => {
    const ratio = total <= 1 ? 1 : idx / (total - 1);
    const sIdx = Math.min(4, Math.max(1, Math.round(1 + ratio * 3)));
    return theme.squares[sIdx];
  };

  metrics.forEach((m, ti) => {
    const cx = towerPositions[ti];
    const x = cx - blockW / 2;
    const count = Math.max(1, Math.min(maxBlocks, Math.round(Math.log10(m.value + 1) * 3.6)));

    // Empty faint guide slots to hint max tower height.
    for (let s = 0; s < maxBlocks; s++) {
      const sy = baselineY - (s + 1) * blockH - s * blockGap;
      blocksMarkup.push(
        `<rect x="${x}" y="${sy}" width="${blockW}" height="${blockH}" rx="3" fill="${theme.squares[0]}" opacity="0.32"/>`
      );
    }

    for (let b = 0; b < count; b++) {
      const by = baselineY - (b + 1) * blockH - b * blockGap;
      const cls = `tw-t${ti}-b${b}`;
      blocksMarkup.push(
        `<rect class="${cls}" x="${x}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${shadeAt(b, count)}"/>`
      );
      const startPct = (ti * 2.1 + b * 0.9).toFixed(1);
      const endPct = (ti * 2.1 + b * 0.9 + 3.8).toFixed(1);
      blockAnimations.push(
        `@keyframes drp${ti}_${b}{0%,${startPct}%{opacity:0;transform:translateY(-28px)}${endPct}%,84%{opacity:1;transform:translateY(0)}91%,95%{opacity:0;transform:translateY(14px)}100%{opacity:1;transform:translateY(0)}}` +
          `.${cls}{animation:drp${ti}_${b} 12s cubic-bezier(.2,.8,.2,1) infinite;}`
      );
    }

    const labelY = baselineY - count * blockH - Math.max(0, count - 1) * blockGap - 10;
    blocksMarkup.push(
      `<text class="tw-num tw-n-${ti}" x="${cx}" y="${labelY}" text-anchor="middle" font-size="15" font-weight="700" fill="${theme.text}">${esc(formatNumber(m.value))}</text>` +
        `<text x="${cx}" y="274" text-anchor="middle" font-size="12" font-weight="700" fill="${theme.secondary}">${esc(m.label)}</text>`
    );
    const numStart = (ti * 2.1 + count * 0.9 + 1.5).toFixed(1);
    const numEnd = (Number(numStart) + 4).toFixed(1);
    blockAnimations.push(
      `@keyframes nm${ti}{0%,${numStart}%{opacity:0}${numEnd}%,84%{opacity:1}91%,95%{opacity:0}100%{opacity:1}}` +
        `.tw-n-${ti}{animation:nm${ti} 12s ease-out infinite;}`
    );
  });

  const extraCss = `@media (prefers-reduced-motion: no-preference){${blockAnimations.join('')}}`;

  const body =
    `<text x="34" y="40" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${title}</text>` +
    (data.isSample ? sampleBadgeSvg(502, 23, theme) : '') +
    `<line x1="34" y1="56" x2="596" y2="56" stroke="${theme.border}" stroke-width="1"/>` +
    `<line x1="34" y1="${baselineY + 3}" x2="596" y2="${baselineY + 3}" stroke="${theme.border}" stroke-width="1"/>` +
    blocksMarkup.join('') +
    `<text x="34" y="302" font-size="11" fill="${theme.secondary}" opacity="0.82">${esc(caption)}</text>`;

  const corpus =
    `${title}Sample data${caption}` +
    metrics.map((m) => `${m.label}${formatNumber(m.value)}`).join('');

  return wrapSvg({
    width,
    height,
    title: 'GitHub Stats',
    textCorpus: corpus,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 5: Languages — 10 x 10 grid (each square = 1%) (630 x 320, half-width)
// ---------------------------------------------------------------------------
async function renderLanguages(data, mode, theme) {
  const width = 630;
  const height = 320;
  const title = 'LANGUAGES';
  const caption = '1 square = 1% by repo bytes';
  const shares = computeLanguageShares(data.languages, theme.langPalette);

  const cells = [];
  for (const share of shares) {
    for (let k = 0; k < share.pct; k++) {
      cells.push(share.color);
    }
  }
  while (cells.length < 100) cells.push(theme.squares[0]);

  const gridX = 38;
  const gridY = 78;
  const pitch = 20;
  const sq = 16.5;

  const rects = [];
  for (let i = 0; i < 100; i++) {
    const row = Math.floor(i / 10);
    const col = i % 10;
    const x = gridX + col * pitch;
    const y = gridY + row * pitch;
    const wave = Math.floor(i / 10);
    rects.push(
      `<rect class="lg-sq lg-w-${wave}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${cells[i]}"/>`
    );
  }

  const rowStep = 31;
  const legendStartY = Math.round(176 - ((shares.length - 1) * rowStep) / 2 + 5);
  const legendMarkup = shares.map((s, idx) => {
    const y = legendStartY + idx * rowStep;
    const barMax = 120;
    const barW = Math.max(4, Math.round((s.pct / 100) * barMax));
    return (
      `<g class="lg-row lg-r-${idx}">` +
      `<rect x="274" y="${y - 11}" width="12" height="12" rx="3" fill="${s.color}"/>` +
      `<text x="296" y="${y}" font-size="13" font-weight="700" fill="${theme.text}">${esc(s.name)}</text>` +
      `<rect x="424" y="${y - 8}" width="${barMax}" height="6" rx="3" fill="${theme.squares[0]}"/>` +
      `<rect x="424" y="${y - 8}" width="${barW}" height="6" rx="3" fill="${s.color}"/>` +
      `<text x="594" y="${y}" text-anchor="end" font-size="13" font-weight="700" fill="${theme.secondary}">${s.pct}%</text>` +
      `</g>`
    );
  });

  const waveCss = Array.from({ length: 10 }, (_, w) => {
    const s = (w * 1.6).toFixed(1);
    const e = (w * 1.6 + 5).toFixed(1);
    return (
      `@keyframes lgPop${w}{0%,${s}%{opacity:.1;transform:scale(.4)}${e}%,84%{opacity:1;transform:scale(1)}91%,95%{opacity:.1;transform:scale(.4)}100%{opacity:1;transform:scale(1)}}` +
      `.lg-w-${w}{transform-box:fill-box;transform-origin:center;animation:lgPop${w} 12s cubic-bezier(.2,.8,.2,1) infinite;}`
    );
  }).join('');

  const legendCss = shares
    .map((_, i) => {
      const s = (4 + i * 2).toFixed(1);
      const e = (4 + i * 2 + 5).toFixed(1);
      return (
        `@keyframes lgRow${i}{0%,${s}%{opacity:0;transform:translateX(8px)}${e}%,84%{opacity:1;transform:translateX(0)}91%,95%{opacity:0}100%{opacity:1;transform:translateX(0)}}` +
        `.lg-r-${i}{animation:lgRow${i} 12s ease-out infinite;}`
      );
    })
    .join('');

  const extraCss = `@media (prefers-reduced-motion: no-preference){${waveCss}${legendCss}}`;

  const body =
    `<text x="34" y="40" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${title}</text>` +
    (data.isSample ? sampleBadgeSvg(502, 23, theme) : '') +
    `<line x1="34" y1="56" x2="596" y2="56" stroke="${theme.border}" stroke-width="1"/>` +
    rects.join('') +
    legendMarkup.join('') +
    `<text x="34" y="302" font-size="11" fill="${theme.secondary}" opacity="0.82">${esc(caption)}</text>`;

  const corpus =
    `${title}Sample data${caption}` + shares.map((s) => `${s.name}${s.pct}%`).join('');

  return wrapSvg({
    width,
    height,
    title: 'Top Languages',
    textCorpus: corpus,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 6: Streak — full year contribution graph + longest streak ripple (1280 x 275)
// ---------------------------------------------------------------------------
async function renderStreak(data, mode, theme) {
  const width = 1280;
  const height = 275;
  const title = 'STREAK';
  const calendar = (data.calendar || []).slice(-371);
  const subtitle = `${formatNumber(data.totalContributions)} contributions in the last year`;

  const gridX = 58;
  const gridY = 98;
  const pitch = 15.6;
  const sq = 12.6;

  // Align to week columns starting from the first Sunday at/before day 0.
  const firstDate = calendar[0]?.date ? new Date(calendar[0].date + 'T00:00:00Z') : new Date();
  const leadingPad = firstDate.getUTCDay();
  const padded = [
    ...Array.from({ length: leadingPad }, () => null),
    ...calendar,
  ];
  const weeks = Math.ceil(padded.length / 7);

  const longestStart = data.longestStreak?.start;
  const longestEnd = data.longestStreak?.end;
  const longestDays = [];

  const rects = [];
  const monthMarks = [];
  const weekMonths = [];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let w = 0; w < weeks; w++) {
    let weekFirstReal = null;
    for (let d = 0; d < 7; d++) {
      const idx = w * 7 + d;
      const day = padded[idx];
      if (!day) continue;
      if (!weekFirstReal) weekFirstReal = day;
      const x = +(gridX + w * pitch).toFixed(1);
      const y = +(gridY + d * pitch).toFixed(1);
      const level = Math.max(0, Math.min(4, day.level ?? 0));
      const inLongest =
        longestStart &&
        longestEnd &&
        day.date >= longestStart &&
        day.date <= longestEnd &&
        day.count > 0;
      const colBucket = Math.min(9, Math.floor((w / Math.max(1, weeks - 1)) * 10));

      if (inLongest) {
        const order = longestDays.length;
        longestDays.push({ order, baseFill: theme.squares[level] });
        rects.push(
          `<rect class="sk-ls sk-ls-${Math.min(11, Math.floor(order / Math.max(1, Math.ceil((data.longestStreak.length || 1) / 12))))}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.6" fill="${theme.accent}" stroke="${mode === 'dark' ? '#FFFFFF' : theme.text}" stroke-width="0.9"/>`
        );
      } else {
        rects.push(
          `<rect class="sk-c sk-w-${colBucket}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.6" fill="${theme.squares[level]}"/>`
        );
      }
    }

    weekMonths.push(weekFirstReal ? Number(weekFirstReal.date.split('-')[1]) - 1 : -1);
  }

  let prevMonth = -1;
  let lastLabelWeek = -99;
  for (let w = 0; w < weeks - 1; w++) {
    const m = weekMonths[w];
    if (m < 0) continue;
    if (m !== prevMonth) {
      prevMonth = m;
      const skipPartialStart =
        w === 0 &&
        ((weekMonths[1] >= 0 && weekMonths[1] !== m) ||
          (weekMonths[2] >= 0 && weekMonths[2] !== m));
      if (!skipPartialStart && w - lastLabelWeek >= 3) {
        monthMarks.push(
          `<text x="${(gridX + w * pitch).toFixed(1)}" y="85" font-size="10" fill="${theme.secondary}">${months[m]}</text>`
        );
        lastLabelWeek = w;
      }
    }
  }

  // Right summary KPI panel.
  const panelX = 918;
  const kpis = [
    {
      label: 'TOTAL CONTRIBUTIONS',
      value: formatNumber(data.totalContributions),
      sub: 'last 12 months',
      accent: theme.text,
    },
    {
      label: 'CURRENT STREAK',
      value: `${data.currentStreak?.length || 0} days`,
      sub:
        data.currentStreak?.length > 0
          ? `${formatDateShort(data.currentStreak.start)} - ${formatDateShort(data.currentStreak.end)}`
          : 'No active streak',
      accent: theme.accentBlue,
    },
    {
      label: 'LONGEST STREAK',
      value: `${data.longestStreak?.length || 0} days`,
      sub:
        data.longestStreak?.length > 0
          ? `${formatDateShort(data.longestStreak.start)} - ${formatDateShort(data.longestStreak.end)}`
          : 'None recorded',
      accent: theme.accent,
    },
  ];

  const kpiMarkup = kpis.map((k, idx) => {
    const ky = 72 + idx * 60;
    return (
      `<g>` +
      `<rect x="${panelX}" y="${ky}" width="326" height="50" rx="10" fill="${theme.cardElevated}" stroke="${idx === 2 ? theme.accent : theme.border}" stroke-width="${idx === 2 ? '1.3' : '1'}"/>` +
      `<text x="${panelX + 16}" y="${ky + 20}" font-size="10" font-weight="700" letter-spacing="0.9" fill="${theme.secondary}">${esc(k.label)}</text>` +
      `<text x="${panelX + 16}" y="${ky + 39}" font-size="16" font-weight="700" fill="${k.accent}">${esc(k.value)}</text>` +
      `<text x="${panelX + 310}" y="${ky + 38}" text-anchor="end" font-size="11" fill="${theme.secondary}">${esc(k.sub)}</text>` +
      `</g>`
    );
  });

  const colCss = Array.from({ length: 10 }, (_, i) => {
    const s = (i * 1.1).toFixed(1);
    const e = (i * 1.1 + 4).toFixed(1);
    return (
      `@keyframes skW${i}{0%,${s}%{opacity:.15}${e}%,84%{opacity:1}91%,95%{opacity:.15}100%{opacity:1}}` +
      `.sk-w-${i}{animation:skW${i} 14s ease-out infinite;}`
    );
  }).join('');

  const streakCss = Array.from({ length: 12 }, (_, i) => {
    const s = (16 + i * 1.5).toFixed(1);
    const e = (16 + i * 1.5 + 3.5).toFixed(1);
    return (
      `@keyframes skL${i}{0%,${s}%{fill:${theme.squares[2]};stroke-opacity:0}${e}%,84%{fill:${theme.accent};stroke-opacity:1}91%,95%{fill:${theme.squares[2]};stroke-opacity:0}100%{fill:${theme.accent};stroke-opacity:1}}` +
      `.sk-ls-${i}{animation:skL${i} 14s ease-out infinite;}`
    );
  }).join('');

  const extraCss = `@media (prefers-reduced-motion: no-preference){${colCss}${streakCss}}`;

  const legendSquares = theme.squares
    .map(
      (c, i) =>
        `<rect x="${98 + i * 16}" y="227" width="12" height="12" rx="2.5" fill="${c}"/>`
    )
    .join('');

  const dayLabels = [
    `<text x="48" y="${(gridY + 1 * pitch + 10).toFixed(1)}" text-anchor="end" font-size="10" fill="${theme.secondary}">Mon</text>`,
    `<text x="48" y="${(gridY + 3 * pitch + 10).toFixed(1)}" text-anchor="end" font-size="10" fill="${theme.secondary}">Wed</text>`,
    `<text x="48" y="${(gridY + 5 * pitch + 10).toFixed(1)}" text-anchor="end" font-size="10" fill="${theme.secondary}">Fri</text>`,
  ].join('');

  const body =
    `<text x="36" y="40" font-size="15" font-weight="700" letter-spacing="1.4" fill="${theme.text}">${title}</text>` +
    `<text x="122" y="40" font-size="12" fill="${theme.secondary}">${esc(subtitle)}</text>` +
    (data.isSample ? sampleBadgeSvg(1150, 22, theme) : '') +
    `<line x1="36" y1="56" x2="1244" y2="56" stroke="${theme.border}" stroke-width="1"/>` +
    monthMarks.join('') +
    dayLabels +
    rects.join('') +
    `<text x="58" y="237" font-size="10" fill="${theme.secondary}">Less</text>` +
    legendSquares +
    `<text x="184" y="237" font-size="10" fill="${theme.secondary}">More</text>` +
    `<rect x="242" y="227" width="12" height="12" rx="2.5" fill="${theme.accent}" stroke="${mode === 'dark' ? '#FFFFFF' : theme.text}" stroke-width="0.9"/>` +
    `<text x="262" y="237" font-size="10" fill="${theme.secondary}">Longest streak highlight</text>` +
    kpiMarkup.join('');

  const corpus = [
    title,
    subtitle,
    'Sample data',
    'MonWedFriLessMoreLongest streak highlight',
    ...months,
    ...kpis.map((k) => `${k.label}${k.value}${k.sub}`),
  ].join('');

  return wrapSvg({
    width,
    height,
    title: 'Contribution Streak',
    textCorpus: corpus,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 7a: Projects Heading (1280 x 68)
// ---------------------------------------------------------------------------
async function renderProjectsHeading(mode, theme) {
  const width = 1280;
  const height = 68;
  const title = 'PROJECTS';
  const subtitle = 'SELECTED REPOS & PACKAGES';

  const squares = Array.from({ length: 12 }, (_, i) => {
    const shade = theme.squares[Math.min(4, Math.floor((i / 11) * 4) + 1)];
    return `<rect class="ph-sq ph-s-${i}" x="${206 + i * 16}" y="27" width="11" height="11" rx="2.5" fill="${shade}"/>`;
  }).join('');

  const sqCss = Array.from({ length: 12 }, (_, i) => {
    const s = (i * 2).toFixed(1);
    const e = (i * 2 + 5).toFixed(1);
    return (
      `@keyframes phP${i}{0%,${s}%{opacity:.22}${e}%,84%{opacity:1}91%,95%{opacity:.22}100%{opacity:1}}` +
      `.ph-s-${i}{animation:phP${i} 10s ease-in-out infinite;}`
    );
  }).join('');

  const extraCss = `@media (prefers-reduced-motion: no-preference){${sqCss}}`;

  const body =
    `<rect x="34" y="25" width="4" height="18" rx="2" fill="${theme.accent}"/>` +
    `<text x="50" y="40" font-size="16" font-weight="700" letter-spacing="1.8" fill="${theme.text}">${title}</text>` +
    squares +
    `<text x="1244" y="39" text-anchor="end" font-size="11" font-weight="700" letter-spacing="1.2" fill="${theme.secondary}">${esc(subtitle)}</text>`;

  return wrapSvg({
    width,
    height,
    title: 'Projects Section',
    textCorpus: `${title}${subtitle}`,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 7b: Individual Project Card (630 x 195, half-width)
// ---------------------------------------------------------------------------
async function renderProjectCard(project, index, mode, theme) {
  const width = 630;
  const height = 195;
  const langColors = {
    Python: theme.accent,
    TypeScript: theme.accentBlue,
    JavaScript: theme.warning,
    Ruby: theme.accentViolet,
    Shell: theme.success,
  };
  const langColor = langColors[project.language] || theme.accent;
  const descLines = wrapText(project.description, 56, 2);

  // Subtle decorative 4x2 pixel motif in top-right corner.
  const rng = createRng(`proj-${project.name}-${index}`);
  const motif = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 4; c++) {
      const shade = rng() > 0.45 ? theme.squares[1 + Math.floor(rng() * 4)] : theme.squares[0];
      motif.push(
        `<rect class="pm-s pm-${(r * 4 + c) % 4}" x="${546 + c * 11}" y="${26 + r * 11}" width="8" height="8" rx="2" fill="${shade}"/>`
      );
    }
  }

  let tagX = 160;
  const tagsMarkup = (project.tags || []).slice(0, 3).map((tag) => {
    const w = Math.max(54, Math.round(tag.length * 7.2 + 22));
    const el =
      `<rect x="${tagX}" y="138" width="${w}" height="24" rx="12" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
      `<text x="${tagX + w / 2}" y="154" text-anchor="middle" font-size="11" font-weight="700" fill="${theme.secondary}">${esc(tag)}</text>`;
    tagX += w + 8;
    return el;
  });

  const extraCss =
    `@media (prefers-reduced-motion: no-preference){` +
    `@keyframes pmPulse0{0%,10%{opacity:.25}20%,82%{opacity:.95}90%,96%{opacity:.25}100%{opacity:.95}}` +
    `.pm-0{animation:pmPulse0 11s ease-in-out ${(index * 0.4).toFixed(2)}s infinite;}` +
    `.pm-1{animation:pmPulse0 11s ease-in-out ${(index * 0.4 + 0.35).toFixed(2)}s infinite;}` +
    `.pm-2{animation:pmPulse0 11s ease-in-out ${(index * 0.4 + 0.7).toFixed(2)}s infinite;}` +
    `.pm-3{animation:pmPulse0 11s ease-in-out ${(index * 0.4 + 1.05).toFixed(2)}s infinite;}` +
    `@keyframes cardGlow${index}{0%,8%{opacity:0;transform:translateY(6px)}18%,84%{opacity:1;transform:translateY(0)}91%,96%{opacity:0}100%{opacity:1;transform:translateY(0)}}` +
    `.prj-body{animation:cardGlow${index} 11s ease-out infinite;}` +
    `}`;

  const descMarkup = descLines
    .map(
      (line, i) =>
        `<text x="34" y="${88 + i * 22}" font-size="13.5" fill="${theme.secondary}">${esc(line)}</text>`
    )
    .join('');

  const body =
    `<g class="prj-body">` +
    `<g transform="translate(32, 26) scale(0.95)" fill="none" stroke="${theme.accent}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>` +
    `</g>` +
    `<text x="64" y="42" font-size="18" font-weight="700" fill="${theme.text}">${esc(project.name)}</text>` +
    motif.join('') +
    `<line x1="34" y1="60" x2="596" y2="60" stroke="${theme.border}" stroke-width="1"/>` +
    descMarkup +
    `<circle cx="40" cy="150" r="5" fill="${langColor}"/>` +
    `<text x="54" y="154" font-size="12" font-weight="700" fill="${theme.text}">${esc(project.language)}</text>` +
    tagsMarkup.join('') +
    `</g>`;

  const corpus = [
    project.name,
    ...descLines,
    project.language,
    ...(project.tags || []),
  ].join('');

  return wrapSvg({
    width,
    height,
    title: `Project: ${project.name}`,
    textCorpus: corpus,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 8: Individual Link Button (305 x 84, quarter-width)
// ---------------------------------------------------------------------------
async function renderLinkCard(link, index, mode, theme) {
  const width = 305;
  const height = 84;
  const iconColors = [theme.accent, theme.accentBlue, theme.accentViolet, theme.success];
  const color = iconColors[index % iconColors.length];

  const handle =
    link.handle.length > 22 ? link.handle.slice(0, 19) + '...' : link.handle;

  const extraCss =
    `@media (prefers-reduced-motion: no-preference){` +
    `@keyframes lkIn${index}{0%,${(index * 2.5).toFixed(1)}%{opacity:.25;transform:scale(.95)}${(index * 2.5 + 8).toFixed(1)}%,84%{opacity:1;transform:scale(1)}91%,95%{opacity:.25;transform:scale(.95)}100%{opacity:1;transform:scale(1)}}` +
    `.lk-wrap{transform-box:fill-box;transform-origin:center;animation:lkIn${index} 10s ease-out infinite;}` +
    `@keyframes lkDot{0%,100%{opacity:1}50%{opacity:.35}}` +
    `.lk-dot{animation:lkDot 2.8s ease-in-out ${(index * 0.4).toFixed(2)}s infinite;}` +
    `}`;

  const body =
    `<g class="lk-wrap">` +
    `<rect x="18" y="20" width="44" height="44" rx="11" fill="${theme.cardElevated}" stroke="${theme.border}" stroke-width="1"/>` +
    getIconMarkup(link.icon, color, 22, 29, 31) +
    `<text x="76" y="38" font-size="15" font-weight="700" fill="${theme.text}">${esc(link.label)}</text>` +
    `<text x="76" y="57" font-size="10.8" fill="${theme.secondary}">${esc(handle)}</text>` +
    `<rect class="lk-dot" x="277" y="37.5" width="9" height="9" rx="2.5" fill="${color}"/>` +
    `</g>`;

  return wrapSvg({
    width,
    height,
    title: `Link: ${link.label}`,
    textCorpus: `${link.label}${handle}`,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// Card 9: Footer — git push origin main progress bar (1280 x 108)
// ---------------------------------------------------------------------------
async function renderFooter(config, mode, theme) {
  const width = 1280;
  const height = 108;
  const cmd = '$ git push origin main';
  const done = 'Everything up-to-date';
  const sub = `${config.username}  ·  ${config.theme.name}  ·  Auto-updated via GitHub Actions`;

  const barCount = 28;
  const barX = 330;
  const barColors = Array.from({ length: barCount }, (_, i) => {
    const t = i / (barCount - 1);
    return t < 0.55 ? theme.accent : t < 0.82 ? theme.accentBlue : theme.accentViolet;
  });
  const barSquares = barColors
    .map(
      (fill, i) =>
        `<rect class="ft-sq ft-s-${i}" x="${barX + i * 22}" y="30" width="17" height="17" rx="3.5" fill="${fill}"/>`
    )
    .join('');

  const barCss = barColors
    .map((fill, i) => {
      const s = (4 + i * 1.4).toFixed(1);
      const e = (4 + i * 1.4 + 2.5).toFixed(1);
      return (
        `@keyframes ftB${i}{0%,${s}%{fill:${theme.squares[0]};opacity:.45}` +
        `${e}%,84%{fill:${fill};opacity:1}` +
        `91%,95%{fill:${theme.squares[0]};opacity:.45}100%{fill:${fill};opacity:1}}` +
        `.ft-s-${i}{animation:ftB${i} 12s ease-out infinite;}`
      );
    })
    .join('');

  const extraCss =
    `@media (prefers-reduced-motion: no-preference){` +
    barCss +
    `@keyframes ftDone{0%,44%{opacity:0;transform:translateX(-6px)}50%,84%{opacity:1;transform:translateX(0)}91%,95%{opacity:0}100%{opacity:1;transform:translateX(0)}}` +
    `.ft-done{animation:ftDone 12s ease-out infinite;}` +
    `}`;

  const body =
    `<text x="36" y="44" font-size="15" font-weight="700" fill="${theme.text}">${esc(cmd)}</text>` +
    barSquares +
    `<g class="ft-done">` +
    `<circle cx="972" cy="39" r="5" fill="${theme.success}"/>` +
    `<text x="986" y="44" font-size="14" font-weight="700" fill="${theme.success}">${esc(done)}</text>` +
    `</g>` +
    `<line x1="36" y1="68" x2="1244" y2="68" stroke="${theme.border}" stroke-width="1"/>` +
    `<text x="36" y="90" font-size="11" fill="${theme.secondary}" opacity="0.82">${esc(sub)}</text>` +
    `<text x="1244" y="90" text-anchor="end" font-size="11" fill="${theme.secondary}" opacity="0.82">github.com/${esc(config.username)}</text>`;

  return wrapSvg({
    width,
    height,
    title: 'Footer — git push origin main',
    textCorpus: `${cmd}${done}${sub}github.com/${config.username}`,
    extraCss,
    body,
    theme,
  });
}

// ---------------------------------------------------------------------------
// README.md Generator (<picture> with prefers-color-scheme)
// ---------------------------------------------------------------------------
function buildReadme(config) {
  const picture = (name, alt, width) =>
    `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img alt="${esc(alt)}" src="profile/cards/${name}-dark.svg" width="${width}"></picture>`;

  const projectRows = [];
  for (let i = 0; i < config.projects.length; i += 2) {
    const p1 = config.projects[i];
    const p2 = config.projects[i + 1];
    const cells = [];
    if (p1) {
      cells.push(`<a href="${p1.url}">${picture(`project-${i + 1}`, `${p1.name} — ${p1.description}`, '49%')}</a>`);
    }
    if (p2) {
      cells.push(`<a href="${p2.url}">${picture(`project-${i + 2}`, `${p2.name} — ${p2.description}`, '49%')}</a>`);
    }
    projectRows.push(`<p align="center">\n  ${cells.join('\n  ')}\n</p>`);
  }

  const linkItems = config.links.map(
    (l, idx) =>
      `<a href="${l.url}">${picture(`link-${idx + 1}`, `${l.label} (${l.handle})`, '23%')}</a>`
  );

  return [
    `<p align="center">`,
    `  ${picture('header', `${config.username} — ${config.role}`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('about', `About ${config.username} as git log`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('stack', `${config.username} tech stack`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('stats', `${config.username} GitHub statistics`, '49%')}`,
    `  ${picture('languages', `${config.username} language breakdown`, '49%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('streak', `${config.username} yearly contribution streak`, '100%')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('projects-heading', 'Selected Projects', '100%')}`,
    `</p>`,
    ``,
    ...projectRows.flatMap((row) => [row, '']),
    `<p align="center">`,
    `  ${linkItems.join('\n  ')}`,
    `</p>`,
    ``,
    `<p align="center">`,
    `  ${picture('footer', 'git push origin main — Everything up-to-date', '100%')}`,
    `</p>`,
    ``,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Main render pipeline
// ---------------------------------------------------------------------------
async function main() {
  await loadFonts();
  await mkdir(cardsDir, { recursive: true });

  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const avatar = await buildAvatarGrid(config.avatar || {});

  let data;
  if (existsSync(dataPath)) {
    const parsed = JSON.parse(await readFile(dataPath, 'utf8'));
    data = { ...parsed, isSample: false };
    console.log('Loaded live GitHub data from profile/data/github.json');
  } else {
    data = buildSampleData(config.username);
    console.log('No profile/data/github.json found — rendering with labeled sample data.');
  }

  let count = 0;
  for (const mode of ['dark', 'light']) {
    const theme = config.theme[mode];
    const outputs = [
      ['header', await renderHeader(config, avatar, mode, theme)],
      ['about', await renderAbout(config, mode, theme)],
      ['stack', await renderStack(config, mode, theme)],
      ['stats', await renderStats(data, mode, theme)],
      ['languages', await renderLanguages(data, mode, theme)],
      ['streak', await renderStreak(data, mode, theme)],
      ['projects-heading', await renderProjectsHeading(mode, theme)],
      ['footer', await renderFooter(config, mode, theme)],
    ];

    for (let i = 0; i < config.projects.length; i++) {
      outputs.push([
        `project-${i + 1}`,
        await renderProjectCard(config.projects[i], i, mode, theme),
      ]);
    }
    for (let i = 0; i < config.links.length; i++) {
      outputs.push([
        `link-${i + 1}`,
        await renderLinkCard(config.links[i], i, mode, theme),
      ]);
    }

    for (const [name, svg] of outputs) {
      await writeFile(path.join(cardsDir, `${name}-${mode}.svg`), svg, 'utf8');
      count += 1;
    }
  }

  await writeFile(readmePath, buildReadme(config), 'utf8');
  console.log(`Rendered ${count} SVG cards into profile/cards/ and updated README.md`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
