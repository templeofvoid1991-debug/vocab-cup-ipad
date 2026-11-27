import { openZip } from './zip.js';

const store = globalThis.TalkscapeInstallStore;
const input = document.querySelector('#packageFile');
const status = document.querySelector('#installStatus');
const title = document.querySelector('h1').textContent;
const progress = document.querySelector('#installProgress');
const panel = document.querySelector('#installedPanel');
const playLink = panel.querySelector('a');
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIPad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', ttf: 'font/ttf', json: 'application/json'
};
const address = path => new URL('game/' + path.split('/').map(encodeURIComponent).join('/'), store.base).href;
const fingerprint = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');

async function installedPackage() {
  const installed = await store.read();
  if (!installed || !(await caches.has(installed.cacheName))) return null;
  const cache = await caches.open(installed.cacheName);
  if ((await cache.keys()).length !== installed.count || !(await cache.match(address('index.html')))) return null;
  return installed;
}

async function install(file) {
  input.disabled = true;
  progress.hidden = false;
  progress.removeAttribute('value');
  status.textContent = 'Spiel-ZIP wird geprüft …';
  let candidate;
  try {
    const expected = await fetch('./package-manifest.json').then(response => response.json());
    const archive = await openZip(file);
    const probes = ['styles.css', 'Material/Kurzanleitung.pdf'];
    if (!probes.every(path => archive.entries.has(expected.root + path))) {
      throw new Error(`Bitte die vollständige ZIP zu „${title}“ auswählen.`);
    }
    const digests = await Promise.all(probes.map(async path => fingerprint(await archive.read(expected.root + path))));
    const versions = [expected.files, expected.previous, ...(expected.older ?? [])].filter(Boolean);
    const match = versions.find(version => probes.every((path, index) => version[path] === digests[index]));
    if (!match) throw new Error('Die ZIP passt nicht zu dieser Ausgabe.');
    const paths = Object.entries(match);
    if (!paths.every(([path]) => archive.entries.has(expected.root + path))) {
      throw new Error(`Bitte die vollständige ZIP zu „${title}“ auswählen.`);
    }
    const previous = await store.read();
    candidate = store.prefix + 'game-' + crypto.randomUUID();
    const cache = await caches.open(candidate);
    progress.max = paths.length;
    progress.value = 0;
    for (const [path, digest] of paths) {
      const bytes = await archive.read(expected.root + path);
      if (await fingerprint(bytes) !== digest) throw new Error('Die ZIP passt nicht zu dieser Ausgabe.');
      const type = mime[path.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream';
      await cache.put(address(path), new Response(bytes, {
        headers: { 'Content-Type': type, 'Content-Length': String(bytes.length), 'Accept-Ranges': 'bytes' }
      }));
      progress.value += 1;
      status.textContent = `${progress.value} von ${paths.length} Dateien gespeichert …`;
    }
    await store.write({cacheName: candidate, count: paths.length});
    candidate = null;
    panel.hidden = false;
    status.textContent = `„${title}“ ist spielbereit. Du kannst es jetzt offline öffnen.`;
    playLink.focus();
    if (previous) await caches.delete(previous.cacheName).catch(() => {});
  } catch (error) {
    if (candidate) await caches.delete(candidate).catch(() => {});
    status.textContent = error.name === 'QuotaExceededError'
      ? 'Der Speicher reicht nicht aus. Schaffe Platz und versuche es erneut.'
      : error.message;
  } finally {
    input.disabled = false;
    input.value = '';
    progress.hidden = true;
  }
}

input.addEventListener('change', async () => {
  const [file] = input.files;
  if (!file) return;
  if (!navigator.locks) {
    await install(file);
    return;
  }
  await navigator.locks.request(store.prefix + 'install', {ifAvailable: true}, async lock => {
    if (lock) await install(file);
    else status.textContent = 'Die Installation läuft bereits in einem anderen Fenster.';
  });
});

try {
  if (!isSecureContext || !navigator.serviceWorker || !('caches' in window)) {
    throw new Error('Öffne die HTTPS-Installationsadresse in Safari.');
  }
  await navigator.serviceWorker.register('./service-worker.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, {once: true});
      if (navigator.serviceWorker.controller) resolve();
    });
  }
  const installed = await installedPackage();
  panel.hidden = !installed;
  document.querySelector('#homeScreen').hidden = standalone;
  if (standalone && installed && !location.search.includes('setup=1')) {
    location.replace(playLink.href);
  } else if (isIPad && !standalone) {
    status.textContent = 'Öffne zuerst das Home-Bildschirm-Symbol. Dort kannst du die ZIP auswählen.';
  } else {
    input.disabled = false;
    status.textContent = installed ? `„${title}“ ist auf diesem Gerät installiert.` : `Bereit für die ZIP zu „${title}“.`;
  }
} catch (error) {
  status.textContent = `Einrichtung noch nicht möglich. ${error.message}`;
}
