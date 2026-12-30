import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const rootDir = resolve(process.cwd());
const publicDir = join(rootDir, 'public');
const screenshotsDir = join(publicDir, 'screenshots');
const finalOgPath = join(screenshotsDir, 'orgx-mcp-og.png');
// The page names the JPEG: WhatsApp skips a picture over about 300 KB. The PNG
// stays at its old address for links and listings that already point there.
const shareJpegPath = join(screenshotsDir, 'orgx-mcp-share.jpg');
const port = 4323;

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function getMimeType(filePath) {
  return mimeTypes[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function createStaticServer(baseDir, listenPort) {
  const server = createServer((req, res) => {
    const requestPath = req.url ? req.url.split('?')[0] : '/';
    const relativePath = requestPath === '/' ? '/index.html' : requestPath;
    const safePath = normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
    let filePath = join(baseDir, safePath);

    if (!filePath.startsWith(baseDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = join(filePath, 'index.html');
    }

    if (!existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    res.writeHead(200, { 'Content-Type': getMimeType(filePath) });
    createReadStream(filePath).pipe(res);
  });

  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(listenPort, '127.0.0.1', () => resolveServer(server));
  });
}

async function captureOg(page, baseUrl) {
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(`${baseUrl}/og-preview.html?v=${Date.now()}`, { waitUntil: 'networkidle' });
  // A missing mark or font would be photographed as a blank, so stop instead.
  await page.evaluate(async () => {
    await document.fonts.ready;
    const blank = [...document.images].filter((image) => !image.naturalWidth);
    if (blank.length) throw new Error(`Images did not load: ${blank.map((image) => image.src)}`);
    if (!document.fonts.check('20px Geist')) throw new Error('Geist did not load');
  });
  await page.screenshot({ path: finalOgPath });
  await page.screenshot({ path: shareJpegPath, type: 'jpeg', quality: 90 });
}

async function main() {
  mkdirSync(screenshotsDir, { recursive: true });

  const server = await createStaticServer(publicDir, port);
  const baseUrl = `http://127.0.0.1:${port}`;
  let browser;

  try {
    const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const ogPage = await browser.newPage({ deviceScaleFactor: 1 });
    await captureOg(ogPage, baseUrl);
    await ogPage.close();

    console.log(`Rendered ${finalOgPath} and ${shareJpegPath}`);
  } finally {
    await browser?.close();
    await new Promise((resolveClose, rejectClose) =>
      server.close((error) => (error ? rejectClose(error) : resolveClose()))
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
