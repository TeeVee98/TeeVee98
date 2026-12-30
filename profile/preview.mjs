import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cardsDir = path.join(rootDir, 'profile', 'cards');
const configPath = path.join(rootDir, 'profile', 'config.json');

const PORT = Number(process.env.PORT || 4321);
const HOST = '127.0.0.1';

async function buildHtml() {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const files = new Set(await readdir(cardsDir));

  const renderSection = (mode) => {
    const src = (name) => `/profile/cards/${name}-${mode}.svg`;
    const pair = (left, right, leftUrl = null, rightUrl = null) => {
      const wrap = (name, url) => {
        const img = `<img src="${src(name)}" alt="${name}" style="width:49%;height:auto;display:block;border-radius:12px;">`;
        return url ? `<a href="${url}" target="_blank" rel="noreferrer" style="width:49%;display:block;">${img.replace('width:49%;', 'width:100%;')}</a>` : img;
      };
      return `<div class="row">${wrap(left, leftUrl)}${wrap(right, rightUrl)}</div>`;
    };
    const full = (name) => `<img class="full" src="${src(name)}" alt="${name}">`;
    const links = config.links
      .map(
        (l, i) =>
          `<a href="${l.url}" target="_blank" rel="noreferrer" class="link-item"><img src="${src(`link-${i + 1}`)}" alt="${l.label}"></a>`
      )
      .join('');

    const projectPairs = [];
    for (let i = 0; i < config.projects.length; i += 2) {
      const a = config.projects[i];
      const b = config.projects[i + 1];
      if (a && b) {
        projectPairs.push(pair(`project-${i + 1}`, `project-${i + 2}`, a.url, b.url));
      } else if (a) {
        projectPairs.push(`<div class="row"><a href="${a.url}" target="_blank" rel="noreferrer" style="width:49%;display:block;"><img src="${src(`project-${i + 1}`)}" alt="${a.name}" style="width:100%;height:auto;display:block;"></a></div>`);
      }
    }

    return [
      full('header'),
      full('about'),
      full('stack'),
      pair('stats', 'languages'),
      full('streak'),
      files.has(`projects-heading-${mode}.svg`) ? full('projects-heading') : '',
      ...projectPairs,
      `<div class="row links-row">${links}</div>`,
      full('footer'),
    ].join('\n');
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${config.username} — Profile README Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      background: #0d1117;
      color: #e6edf3;
      transition: background 180ms ease, color 180ms ease;
    }
    body.mode-light { background: #f3f6fa; color: #1f2328; }
    header.bar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 24px;
      background: rgba(13, 17, 23, 0.9);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid #30363d;
    }
    body.mode-light header.bar {
      background: rgba(255, 255, 255, 0.92);
      border-bottom-color: #d0d7de;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 14px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #51F0CE; box-shadow: 0 0 10px #51F0CE; }
    body.mode-light .dot { background: #006C6A; box-shadow: none; }
    .controls { display: flex; gap: 8px; }
    button {
      border: 1px solid #30363d;
      background: #161b22;
      color: #e6edf3;
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    body.mode-light button { background: #ffffff; color: #1f2328; border-color: #d0d7de; }
    button.active { background: #51F0CE; color: #04201C; border-color: #51F0CE; }
    body.mode-light button.active { background: #006C6A; color: #ffffff; border-color: #006C6A; }
    main { padding: 28px 20px 64px; display: flex; justify-content: center; gap: 24px; flex-wrap: wrap; }
    .pane {
      width: 100%;
      max-width: 896px;
      border-radius: 14px;
      padding: 24px;
      border: 1px solid #30363d;
      background: #0d1117;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .pane.light { background: #ffffff; border-color: #d0d7de; color: #1f2328; }
    .pane-title {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      opacity: 0.7;
      margin-bottom: 2px;
    }
    img.full { width: 100%; height: auto; display: block; border-radius: 12px; }
    .row { display: flex; justify-content: space-between; align-items: stretch; gap: 2%; }
    .links-row { gap: 2.6%; }
    .link-item { width: 23%; display: block; }
    .link-item img { width: 100%; height: auto; display: block; border-radius: 10px; }
    body.mode-dark #pane-light { display: none; }
    body.mode-light #pane-dark { display: none; }
    body.mode-both .pane { max-width: 680px; }
    .note { text-align: center; font-size: 12px; opacity: 0.65; margin-top: 8px; }
  </style>
</head>
<body class="mode-dark">
  <header class="bar">
    <div class="brand">
      <span class="dot"></span>
      <span>${config.username} · Synapse Neural QA · GitHub README Preview</span>
    </div>
    <div class="controls">
      <button id="btn-dark" class="active">Dark (#0D1117)</button>
      <button id="btn-light">Light (#FFFFFF)</button>
      <button id="btn-both">Side-by-side</button>
      <button id="btn-replay">Replay animations</button>
    </div>
  </header>
  <main>
    <section id="pane-dark" class="pane dark">
      <div class="pane-title">GitHub Dark Mode · 896px README width</div>
      ${renderSection('dark')}
    </section>
    <section id="pane-light" class="pane light">
      <div class="pane-title">GitHub Light Mode · 896px README width</div>
      ${renderSection('light')}
    </section>
  </main>
  <script>
    const body = document.body;
    const buttons = { dark: document.getElementById('btn-dark'), light: document.getElementById('btn-light'), both: document.getElementById('btn-both') };
    function setMode(mode) {
      body.className = 'mode-' + mode;
      Object.entries(buttons).forEach(([k, el]) => el.classList.toggle('active', k === mode));
    }
    buttons.dark.onclick = () => setMode('dark');
    buttons.light.onclick = () => setMode('light');
    buttons.both.onclick = () => setMode('both');
    document.getElementById('btn-replay').onclick = () => {
      const bust = '?t=' + Date.now();
      document.querySelectorAll('img').forEach((img) => {
        img.src = img.src.split('?')[0] + bust;
      });
    };
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
      const html = await buildHtml();
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (reqUrl.pathname.startsWith('/profile/cards/') && reqUrl.pathname.endsWith('.svg')) {
      const filename = path.basename(reqUrl.pathname);
      if (!/^[a-z0-9-]+\.svg$/i.test(filename)) {
        res.writeHead(400);
        res.end('Bad filename');
        return;
      }
      const filePath = path.join(cardsDir, filename);
      const data = await readFile(filePath);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(data);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Preview server running at http://${HOST}:${PORT}/`);
});
