// WebDesk UI-Regressionstest (Playwright).
// Aufruf:  WD_USER=<benutzer> WD_PASS=<passwort> node ui.test.js [screenshot-ordner]
// Optional: WD_URL (Standard http://127.0.0.1:8700/), WD_CHROME (Pfad zu Chromium, sonst das von Playwright installierte)
// Der Test legt im Home des Users einen Ordner wd-uitest-* an und löscht ihn am Ende wieder.
// Er schließt nur Terminals, die er selbst geöffnet hat.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { codeFor } from '../../gateway/totp.js';

const URL_ = process.env.WD_URL || 'http://127.0.0.1:8700/';
const USER = process.env.WD_USER,
  PASS = process.env.WD_PASS;
const CHROME = process.env.WD_CHROME;
const SHOTS = process.argv[2] || null;
if (!USER || !PASS) {
  console.error('WD_USER oder WD_PASS fehlt');
  process.exit(2);
}

const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== '' ? '  [' + info + ']' : ''}`);
};

(async () => {
  const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const shot = async (n, opt = {}) => {
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await p.screenshot({ path: path.join(SHOTS, n + '.png'), ...opt });
    }
  };

  // Dialoge: funktioniert mit nativen prompt()/confirm() und mit eigenen Dialogen (.wd-dlg)
  let pending;
  p.on('dialog', (d) => {
    if (d.type() === 'beforeunload') return d.accept();
    const a = pending;
    pending = undefined;
    a === false ? d.dismiss() : d.accept(typeof a === 'string' ? a : undefined);
  });
  const answer = async (action, val) => {
    pending = val;
    await action();
    const dlg = p.locator('.wd-dlg');
    try {
      await dlg.waitFor({ timeout: 500 });
    } catch {
      return;
    }
    pending = undefined;
    if (typeof val === 'string') await dlg.locator('input').fill(val);
    if (val === false) await dlg.locator('button').first().click();
    else await dlg.locator('button.wd-primary').click();
    await dlg.waitFor({ state: 'detached' });
  };
  const fbtn = (scope, title) => p.locator(`${scope} button[title^="${title}"]`);
  const crumbs = (scope = '#files') =>
    p
      .locator(scope + ' .crumbs')
      .innerText()
      .then((t) => t.replace(/\s+/g, ''));
  const row = (name, scope = '#files') =>
    p.locator(scope + ' .row').filter({
      has: p.locator('.n', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }),
    });

  // ---------- Login ----------
  await p.goto(URL_);
  await p.waitForSelector('#login:not([hidden])');
  await shot('01-login');
  await p.fill('#lu', USER);
  await p.fill('#lp', PASS);
  await p.click('#lf button');
  await p.waitForSelector('#app:not([hidden])');
  await p.waitForSelector('#files .row');
  const home = await p.evaluate(() =>
    fetch('/api/me')
      .then((r) => r.json())
      .then((j) => j.home),
  );
  check('Login', true, home);
  const termsBefore = await p.evaluate(() =>
    fetch('/api/term/list')
      .then((r) => r.json())
      .then((j) => j.ids),
  );
  await p.waitForTimeout(1200);
  await shot('02-start');

  // ---------- Dateiliste ----------
  const dir = 'wd-uitest-' + Date.now().toString(36),
    abs = path.join(home, dir);
  try {
    await answer(() => fbtn('#files', 'Neuer Ordner').click(), dir);
    await row(dir).waitFor();
    check('Neuer Ordner erscheint in der Liste', fs.existsSync(abs));

    // Klick wählt aus, ohne die Zeile neu aufzubauen (sonst geht der Doppelklick kaputt)
    await row(dir).evaluate((r) => {
      r.__mark = 1;
    });
    await row(dir).click();
    check('Klick setzt Klasse sel', await row(dir).evaluate((r) => r.classList.contains('sel')));
    check('Zeile wird beim Klick nicht neu aufgebaut', await row(dir).evaluate((r) => r.__mark === 1));
    check(
      'Umbenennen/Löschen/Herunterladen aktiv bei Auswahl',
      (await fbtn('#files', 'Umbenennen').isEnabled()) &&
        (await fbtn('#files', 'Löschen').isEnabled()) &&
        (await fbtn('#files', 'Auswahl herunterladen').isEnabled()),
    );
    await p
      .locator('#files .list')
      .click({ position: { x: 300, y: (await p.locator('#files .list').boundingBox()).height - 6 } })
      .catch(() => {});

    await row(dir).dblclick();
    await p.waitForFunction((d) => document.querySelector('#files .crumbs').innerText.includes(d), dir);
    check('Doppelklick öffnet Ordner', (await crumbs()).endsWith(dir), await crumbs());
    await shot('03-leerer-ordner');

    // Zurück / Vor
    const bk = fbtn('#files', 'Zurück'),
      fw = fbtn('#files', 'Wieder');
    await bk.click();
    await p.waitForFunction((d) => !document.querySelector('#files .crumbs').innerText.includes(d), dir);
    check('Zurück', !(await crumbs()).includes(dir) && (await fw.isEnabled()));
    await fw.click();
    await p.waitForFunction((d) => document.querySelector('#files .crumbs').innerText.includes(d), dir);
    check('Vor', (await crumbs()).endsWith(dir) && (await fw.isDisabled()));

    // Seitenleiste
    await p.locator('#files .side div', { hasText: 'Home' }).click();
    await row(dir).waitFor();
    check('Seitenleiste: Home', (await p.locator('#files .side .on').count()) === 1);
    await row(dir).dblclick();
    await p.waitForFunction((d) => document.querySelector('#files .crumbs').innerText.includes(d), dir);

    // Unterordner, umbenennen, löschen
    await answer(() => fbtn('#files', 'Neuer Ordner').click(), 'alt');
    await row('alt').click();
    await answer(() => fbtn('#files', 'Umbenennen').click(), 'neu');
    await row('neu').waitFor();
    check('Umbenennen', fs.existsSync(path.join(abs, 'neu')) && !fs.existsSync(path.join(abs, 'alt')));
    await row('neu').click();
    await p.keyboard.press('Shift+Delete');
    await p.locator('.wd-dlg button', { hasText: 'Abbrechen' }).click();
    check('Endgültig löschen abbrechen lässt den Ordner stehen', fs.existsSync(path.join(abs, 'neu')));
    await fbtn('#files', 'Löschen').click();
    await row('neu').waitFor({ state: 'detached' });
    check('Löschen', !fs.existsSync(path.join(abs, 'neu')));
    await p.locator('#files .side .wd-trash').click();
    await row('neu').click();
    await shot('03-papierkorb');
    await fbtn('#files', 'Auswahl dorthin').click();
    await row('neu').waitFor({ state: 'detached' });
    check('Papierkorb: wiederherstellen', fs.existsSync(path.join(abs, 'neu')));
    await fbtn('#files', 'Zurück').click();
    await row('neu').click();
    await answer(() => p.keyboard.press('Shift+Delete'), true);
    await row('neu').waitFor({ state: 'detached' });
    check('Endgültig löschen', !fs.existsSync(path.join(abs, 'neu')));

    // Hochladen
    const up = path.join(import.meta.dirname, 'upload-probe.txt');
    fs.writeFileSync(up, 'probe\n');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), fbtn('#files', 'Dateien auswählen').click()]);
    await fc.setFiles(up);
    await row('upload-probe.txt').waitFor();
    check('Hochladen', fs.readFileSync(path.join(abs, 'upload-probe.txt'), 'utf8') === 'probe\n');
    const uploadAgain = async (text, button) => {
      fs.writeFileSync(up, text);
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), fbtn('#files', 'Dateien auswählen').click()]);
      await chooser.setFiles(up);
      await p.locator('.wd-dlg button', { hasText: button }).click();
      await p.locator('.wd-dlg').waitFor({ state: 'detached' });
      await p.waitForTimeout(400);
      return fs.readFileSync(path.join(abs, 'upload-probe.txt'), 'utf8');
    };
    check('Hochladen fragt vor dem Überschreiben', (await uploadAgain('neu', 'Abbrechen')) === 'probe\n');
    check(
      'Hochladen: beide behalten',
      (await uploadAgain('neu', 'Beide behalten')) === 'probe\n' &&
        fs.readFileSync(path.join(abs, 'upload-probe (2).txt'), 'utf8') === 'neu',
    );
    check('Hochladen: überschreiben', (await uploadAgain('neu', 'Überschreiben')) === 'neu');
    fs.unlinkSync(up);

    // Kopieren, ausschneiden, einfügen
    await answer(() => fbtn('#files', 'Neuer Ordner').click(), 'ziel');
    await row('upload-probe.txt').click();
    await p.keyboard.press('Control+c');
    await p.keyboard.press('Control+v');
    await row('upload-probe (3).txt').waitFor();
    check('Kopieren im selben Ordner', true);
    await row('ziel').dblclick();
    await p.waitForFunction(() => document.querySelector('#files .crumbs').innerText.includes('ziel'));
    await fbtn('#files', 'Hier einfügen').click();
    await row('upload-probe.txt').waitFor();
    check('In anderen Ordner kopieren', fs.existsSync(path.join(abs, 'upload-probe.txt')));
    await fbtn('#files', 'Zurück').click();
    await row('upload-probe.txt').click();
    await p.keyboard.press('Control+x');
    check('Ausgeschnittenes ist blass', (await p.locator('#files .row.wd-cut').count()) === 1);
    await row('ziel').dblclick();
    await p.waitForFunction(() => document.querySelector('#files .crumbs').innerText.includes('ziel'));
    await p.locator('#files .list').click({ position: { x: 200, y: 120 } });
    await p.keyboard.press('Control+v');
    await p.locator('.wd-dlg').waitFor();
    await shot('03-konflikt');
    await p.locator('.wd-dlg button', { hasText: 'Überschreiben' }).click();
    await p.waitForFunction(() => document.querySelector('#toast').textContent === 'Verschoben');
    check('Ausschneiden und überschreiben', !fs.existsSync(path.join(abs, 'upload-probe.txt')));
    await fbtn('#files', 'Zurück').click();
    await row('ziel').waitFor();

    // Suche
    await p.locator('#files .list').click({ position: { x: 200, y: 5 } });
    await fbtn('#files', 'Suchen').click();
    await p.keyboard.type('PROBE.TXT');
    await row('upload-probe.txt').waitFor();
    check(
      'Suche findet Dateien in Unterordnern',
      (await p.locator('#files .row').count()) === 1 &&
        (await p.locator('#files .row .wd-where').innerText()) === 'ziel',
    );
    await shot('03-suche');
    await p.locator('#files .wd-search').press('Escape');
    await row('ziel').waitFor();
    check('Esc beendet die Suche', await p.locator('#files .crumbs').isVisible());

    // Vorschau
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    fs.writeFileSync(path.join(abs, 'bild.png'), Buffer.from(png, 'base64'));
    fs.writeFileSync(path.join(abs, 'bild2.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    await fbtn('#files', 'Zurück').click();
    await fbtn('#files', 'Wieder').click();
    await row('bild.png').dblclick();
    const loaded = (width) =>
      p.waitForFunction((w) => document.querySelector('.wd-stage img')?.naturalWidth === w, width);
    await loaded(1);
    await p.keyboard.press('ArrowRight');
    await loaded(9);
    check('Vorschau mit Pfeiltasten', (await p.locator('.wd-preview b').innerText()) === 'bild2.svg');
    await p.keyboard.press('Escape');
    check('Esc schließt die Vorschau', (await p.locator('.wd-preview').count()) === 0);
    for (const name of ['bild.png', 'bild2.svg', 'upload-probe (2).txt', 'upload-probe (3).txt']) {
      fs.rmSync(path.join(abs, name));
    }

    // Strg-/Umschalt-Auswahl
    for (const n of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(abs, n), n);
    await p.locator('#files .side div', { hasText: 'Home' }).click();
    await row(dir).waitFor();
    await row(dir).dblclick();
    await row('c.txt').waitFor();
    await row('a.txt').click();
    await row('c.txt').click({ modifiers: ['Shift'] });
    check('Umschalt-Klick wählt Bereich', (await p.locator('#files .row.sel').count()) === 3);
    await row('b.txt').click({ modifiers: ['Control'] });
    check('Strg-Klick nimmt Eintrag heraus', (await p.locator('#files .row.sel').count()) === 2);
    await shot('04-auswahl');

    // ---------- Editor ----------
    await answer(() => fbtn('#files', 'Neue Datei').click(), 'probe.js');
    await p.waitForSelector('#editor:not([hidden]) .monaco-editor', { timeout: 30000 });
    await p.waitForTimeout(800);
    const eb = await p.locator('#edhost').boundingBox();
    check(
      'Editor hat eine Größe',
      eb && eb.height > 300 && eb.width > 500,
      eb && `${Math.round(eb.width)}x${Math.round(eb.height)}`,
    );
    await p.click('#edhost .view-lines');
    await p.keyboard.type('const gruss = "Hallo Welt";\n// zweite Zeile');
    await p.waitForTimeout(300);
    check('Tab zeigt ungespeicherte Änderung', (await p.locator('#tabs .tab .dot').count()) === 1);
    check(
      'Sprache erkannt',
      (await p.locator('#edlang').innerText()).includes('javascript'),
      await p.locator('#edlang').innerText(),
    );
    await shot('05-editor');
    await p.keyboard.press('Control+s');
    await p.waitForFunction(() => !document.querySelector('#tabs .tab .dot'));
    check(
      'Strg+S speichert',
      fs.readFileSync(path.join(abs, 'probe.js'), 'utf8') === 'const gruss = "Hallo Welt";\n// zweite Zeile',
    );
    await p.click('#edhide');
    check(
      'Editor ausblenden, Knopf in der Kopfzeile',
      (await p.locator('#editor').isHidden()) &&
        (await p.locator('#edbtn').isVisible()) &&
        (await p.locator('#edbtn').innerText()).includes('1'),
      await p.locator('#edbtn').innerText(),
    );
    await row('a.txt').dblclick();
    await p.waitForFunction(() => document.querySelectorAll('#tabs .tab').length === 2);
    check('Doppelklick auf Datei öffnet zweiten Tab', (await p.locator('#tabs .tab.on').count()) === 1);
    await p.locator('#tabs .tab').first().click();
    await p.waitForTimeout(200);
    check('Tab wechseln', (await p.locator('#edmsg').innerText()).endsWith('probe.js'));
    await p.locator('#tabs .tab .x').last().click();
    await p.waitForFunction(() => document.querySelectorAll('#tabs .tab').length === 1);
    await p.click('#edclose');
    await p.waitForTimeout(200);
    check(
      'Alle Tabs schließen blendet Editor aus',
      (await p.locator('#editor').isHidden()) && (await p.locator('#edbtn').isHidden()),
    );

    // ---------- Detailansicht ----------
    await fbtn('#files', 'Detaillierte Ansicht').click();
    await p.waitForSelector('#modal:not([hidden]) .row');
    check(
      'Detailansicht zeigt Größe und Datum',
      (await row('a.txt', '#mfiles').locator('.m').isVisible()) &&
        (await row('a.txt', '#mfiles').locator('.d').isVisible()),
    );
    await shot('06-detailansicht');
    await fbtn('#mfiles', 'Raster/Liste').click();
    check('Rasteransicht', (await p.locator('#mfiles .list.grid').count()) === 1);
    await shot('07-raster');
    await fbtn('#mfiles', 'Raster/Liste').click();
    await p.keyboard.press('Escape');
    check('Esc schließt Detailansicht', await p.locator('#modal').isHidden());
  } finally {
    fs.rmSync(abs, { recursive: true, force: true });
  }
  await p.locator('#files .side div', { hasText: 'Home' }).click();
  await p.waitForTimeout(400);

  // ---------- Terminals ----------
  const tree = () => p.evaluate(() => JSON.parse(localStorage.wdTree || 'null'));
  const leaves = (n, o = []) => (n ? (n.t === 'leaf' ? o.push(n.id) : n.kids.forEach((k) => leaves(k, o)), o) : o);
  const shape = async () => {
    const f = (n) =>
      !n
        ? 'leer'
        : n.t === 'leaf'
          ? n.id.slice(-2)
          : (n.dir === 'row' ? '[' : '(') + n.kids.map(f).join(' ') + (n.dir === 'row' ? ']' : ')');
    return f(await tree());
  };
  const idx = async (id) => leaves(await tree()).indexOf(id);
  const mine = [];
  const paneCount0 = await p.locator('.tp').count();
  const serverIds = () =>
    p.evaluate(() =>
      fetch('/api/term/list')
        .then((r) => r.json())
        .then((j) => j.ids),
    );
  for (let i = 0; i < 3; i++) {
    const before = leaves(await tree());
    await p.click('#newterm');
    await p.waitForFunction((n) => document.querySelectorAll('.tp').length === n, paneCount0 + i + 1);
    await p.waitForTimeout(600);
    mine.push(leaves(await tree()).find((x) => !before.includes(x)));
  }
  check('Drei neue Terminals', (await p.locator('.tp').count()) === paneCount0 + 3);
  const widths = await p.evaluate(() =>
    [...document.querySelectorAll('.tp')].map((t) => t.getBoundingClientRect().width),
  );
  check(
    'Neue Terminals sind gleich breit',
    Math.max(...widths) - Math.min(...widths) < 2,
    widths.map(Math.round).join(' '),
  );
  const inside = await p.evaluate(() => {
    const s = document.querySelector('#stack').getBoundingClientRect();
    return [...document.querySelectorAll('.tp')].every((t) => {
      const r = t.getBoundingClientRect();
      return (
        r.width > 80 &&
        r.height > 60 &&
        r.left >= s.left - 1 &&
        r.right <= s.right + 1 &&
        r.top >= s.top - 1 &&
        r.bottom <= s.bottom + 1
      );
    });
  });
  check('Kacheln liegen innerhalb von #stack und haben eine Größe', inside);
  const xt = await p.evaluate(() =>
    [...document.querySelectorAll('.tp')].every((t) => {
      const b = t.querySelector('.tb').getBoundingClientRect(),
        x = t.querySelector('.xterm-screen').getBoundingClientRect();
      return x.width > 60 && x.height > 30 && x.right <= b.right + 1 && x.bottom <= b.bottom + 1;
    }),
  );
  check('xterm passt in seine Kachel', xt);

  const drag = async (srcId, dstId, pos) => {
    const bf = await p
        .locator('.tp .bar')
        .nth(await idx(srcId))
        .boundingBox(),
      t = await p
        .locator('.tp')
        .nth(await idx(dstId))
        .boundingBox();
    const tx = pos === 'left' ? t.x + 25 : pos === 'right' ? t.x + t.width - 25 : t.x + t.width / 2,
      ty = pos === 'top' ? t.y + 45 : pos === 'bottom' ? t.y + t.height - 20 : t.y + t.height / 2;
    await p.mouse.move(bf.x + 40, bf.y + bf.height / 2);
    await p.mouse.down();
    await p.mouse.move(bf.x + 60, bf.y + 10, { steps: 4 });
    await p.mouse.move(tx, ty, { steps: 12 });
    await p.waitForTimeout(200);
    const ov = await p.locator('.dz:visible').count();
    if (SHOTS && pos === 'bottom') await shot('09-ziehen');
    await p.mouse.up();
    await p.waitForTimeout(600);
    return ov;
  };
  await shot('08-terminals');
  const s0 = await shape();
  const ov1 = await drag(mine[2], mine[0], 'bottom');
  const s1 = await shape();
  check('Ziehen zeigt Zielhälfte und stapelt Terminals', ov1 === 1 && s1 !== s0 && s1.includes('('), `${s0} -> ${s1}`);
  const ov2 = await drag(mine[1], mine[2], 'left');
  const s2 = await shape();
  check('Ziehen nach links legt Terminals nebeneinander', ov2 === 1 && s2 !== s1, s2);

  // Trennlinie zwischen Kacheln ziehen
  const g = p.locator('#stack .gut').first(),
    gb = await g.boundingBox(),
    horiz = await g.evaluate((e) => e.classList.contains('th'));
  const flexBefore = await p.evaluate(() => JSON.stringify(JSON.parse(localStorage.wdTree)));
  await p.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await p.mouse.down();
  await p.mouse.move(gb.x + gb.width / 2 + (horiz ? 60 : 0), gb.y + gb.height / 2 + (horiz ? 0 : 40), { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  check(
    'Trennlinie ändert die Größen',
    flexBefore !== (await p.evaluate(() => JSON.stringify(JSON.parse(localStorage.wdTree)))),
  );

  // Tippen
  await p
    .locator('.tp .tb')
    .nth(await idx(mine[0]))
    .click();
  await p.keyboard.type('echo WD-$((40+2))-OK\n');
  await p
    .waitForFunction(
      (i) => document.querySelectorAll('.tp .xterm-rows')[i].innerText.includes('WD-42-OK'),
      await idx(mine[0]),
      { timeout: 5000 },
    )
    .catch(() => {});
  check(
    'Terminal nimmt Eingaben an',
    (
      await p
        .locator('.tp .xterm-rows')
        .nth(await idx(mine[0]))
        .innerText()
    ).includes('WD-42-OK'),
  );
  await p.keyboard.type(
    'ls --color=always -la /etc | head -20; printf "\\e[31mrot \\e[32mgruen \\e[33mgelb \\e[34mblau \\e[35mmagenta \\e[36mcyan\\e[0m\\n"\n',
  );
  await p.waitForTimeout(700);
  await shot('10-terminals-gekachelt');

  // Teiler zwischen Dateien und Terminals
  const sb = await p.locator('#split').boundingBox(),
    fh = (await p.locator('#files').boundingBox()).height;
  await p.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await p.mouse.down();
  await p.mouse.move(sb.x + sb.width / 2, sb.y - 120, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const fh2 = (await p.locator('#files').boundingBox()).height;
  check('Teiler zwischen Dateien und Terminals', fh2 < fh - 80, `${Math.round(fh)} -> ${Math.round(fh2)}`);
  await shot('11-teiler-verschoben');

  // Neu laden behält das Layout
  const before = await shape();
  await p.reload();
  await p.waitForSelector('#app:not([hidden])');
  await p.waitForFunction((n) => document.querySelectorAll('.tp').length === n, paneCount0 + 3);
  await p.waitForTimeout(1200);
  check('Layout bleibt nach Neuladen', before === (await shape()), before);
  check(
    'Terminal-Ausgabe bleibt nach Neuladen',
    (
      await p
        .locator('.tp .xterm-rows')
        .nth(await idx(mine[0]))
        .innerText()
    ).includes('magenta'),
  );
  await shot('12-nach-neuladen');

  // Nur die eigenen Terminals schließen
  for (const id of mine) {
    await p
      .locator('.tp')
      .nth(await idx(id))
      .locator('.bar button')
      .click();
    await p.waitForTimeout(400);
  }
  check('Eigene Terminals geschlossen', (await p.locator('.tp').count()) === paneCount0);
  const after = await serverIds();
  check(
    'Vorher offene Terminals unberührt',
    termsBefore.every((i) => after.includes(i)) && after.length === termsBefore.length,
    `${termsBefore.length} vorher, ${after.length} nachher`,
  );
  await shot('13-ende');

  // schmales Fenster
  await p.setViewportSize({ width: 620, height: 800 });
  await p.waitForTimeout(500);
  await shot('14-schmal');
  await p.setViewportSize({ width: 1440, height: 900 });

  await p.click('#logout');
  await p.waitForSelector('#login:not([hidden])');
  check('Abmelden', true);
  const unexpected = errors.filter((text) => !text.includes('409')); // the server asks before overwriting
  check('Keine Fehler in der Browser-Konsole', unexpected.length === 0, unexpected.slice(0, 5).join(' | '));

  // ---------- Zwei-Faktor-Anmeldung (wird am Ende wieder ausgeschaltet) ----------
  const login = async () => {
    await p.fill('#lu', USER);
    await p.fill('#lp', PASS);
    await p.click('#lf button');
  };
  const confirm = async (title, value) => {
    const dialog = p.locator('.wd-dlg', { hasText: title });
    await dialog.waitFor();
    if (value) await dialog.locator('input').fill(value);
    await dialog.locator('button.wd-primary').click();
  };
  const step = (offset) => Math.floor(Date.now() / 30_000) + offset;
  await login();
  await p.waitForSelector('#app:not([hidden])');
  await p.click('#who');
  await confirm('Zwei-Faktor-Anmeldung ist aus');
  await confirm('Passwort bestätigen', PASS + 'x');
  await p.waitForSelector('.wd-dlg .wd-error');
  check('2FA: falsches Passwort wird abgelehnt', true);
  await confirm('Passwort bestätigen', PASS);
  await p.waitForSelector('.wd-qr svg');
  const base32 = (await p.locator('.wd-qr code').innerText()).replace(/\s/g, '');
  const bits = [...base32].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'));
  const secret = Buffer.from(
    bits
      .join('')
      .match(/.{8}/g)
      .map((byte) => parseInt(byte, 2)),
  );
  await shot('15-2fa-einrichten');
  await confirm('Mit der App scannen', codeFor(secret, step(-1)));
  await p.waitForSelector('.wd-codes');
  const spare = (await p.locator('.wd-codes').innerText()).split('\n');
  check('2FA: acht Ersatzcodes', spare.length === 8);
  await confirm('Ersatzcodes aufbewahren');
  await p.click('#logout');
  await p.waitForSelector('#login:not([hidden])');
  await login();
  await p.waitForSelector('#lcf:not([hidden])');
  await p.fill('#lc', '000000');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('#le').textContent.includes('Code'));
  check('2FA: falscher Code wird abgelehnt', await p.locator('#app').isHidden());
  await p.fill('#lc', codeFor(secret, step(0)));
  await p.keyboard.press('Enter');
  await p.waitForSelector('#app:not([hidden])');
  check('2FA: Anmeldung mit Code', true);
  await p.click('#who');
  await confirm('Zwei-Faktor-Anmeldung ist an');
  await confirm('Passwort bestätigen', PASS);
  await confirm('Code aus der App oder Ersatzcode', spare[0]);
  await p.waitForFunction(() => document.querySelector('#toast').textContent.includes('ist aus'));
  check('2FA: ausschalten mit Ersatzcode', true);
  await p.click('#logout');

  // ---------- Handy ----------
  const phoneContext = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  const phone = await phoneContext.newPage();
  const touch = await phoneContext.newCDPSession(phone);
  const finger = (type, x, y) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const files = ['eins.txt', 'zwei.txt'];
  fs.mkdirSync(abs);
  for (const name of files) fs.writeFileSync(path.join(abs, name), name);
  try {
    await phone.goto(URL_);
    await phone.fill('#lu', USER);
    await phone.fill('#lp', PASS);
    await phone.tap('#lf button');
    const entry = (name) => phone.locator('#files .row', { hasText: name });
    await entry(dir).waitFor();
    check('Handy: zeigt nur die Dateien', await phone.locator('#terms').isHidden());
    await entry(dir).tap();
    await entry('eins.txt').waitFor();
    check('Handy: antippen öffnet', true);
    const rowBox = await entry('eins.txt').boundingBox();
    await finger('touchStart', rowBox.x + 90, rowBox.y + 20);
    await phone.waitForTimeout(650);
    await finger('touchEnd');
    await entry('zwei.txt').tap();
    check('Handy: lange drücken wählt aus', (await phone.locator('#files .row.sel').count()) === 2);
    if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, '16-handy-dateien.png') });

    await phone.tap('#views [data-view="terms"]');
    const shells = await phone.locator('.tp').count();
    await phone.tap('#newterm');
    await phone.waitForFunction((n) => document.querySelectorAll('#termtabs button').length === n + 1, shells);
    check('Handy: ein Terminal auf einmal', (await phone.locator('.tp.wd-current').count()) === 1);
    await phone.waitForTimeout(800);
    const screen = () => phone.locator('.tp.wd-current .xterm-rows').innerText();
    await phone.keyboard.type('sleep 99\n');
    await phone.locator('#keys button', { hasText: /^Strg$/ }).tap();
    await phone.keyboard.type('c');
    await phone.keyboard.type('seq 300\n');
    await phone.waitForFunction(() => document.querySelector('.tp.wd-current .xterm-rows').innerText.includes('300'));
    check('Handy: Strg aus der Tastenleiste', true);
    const box = await phone.locator('.tp.wd-current .tb').boundingBox();
    const swipe = async (from, to) => {
      await finger('touchStart', box.x + 100, box.y + from);
      for (let i = 1; i <= 20; i++) await finger('touchMove', box.x + 100, box.y + from + ((to - from) * i) / 20);
      await finger('touchEnd');
      await phone.waitForTimeout(400);
    };
    await swipe(50, 350);
    check('Handy: Terminal mit dem Finger scrollen', !(await screen()).includes('300'));
    await swipe(350, 20);
    await phone.keyboard.type('clear; printf "\\e[?1049h"; cat -v\n'); // a full-screen program gets arrow keys
    await phone.waitForTimeout(300);
    await swipe(300, 100);
    check('Handy: Wischen in Vollbild-Programmen', (await screen()).includes('^[[B^[[B'));
    if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, '17-handy-terminal.png') });
    await phone.locator('.tp.wd-current .bar button').tap();
  } finally {
    fs.rmSync(abs, { recursive: true, force: true });
  }

  await b.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} bestanden`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.error('ABBRUCH', e);
  process.exit(1);
});
