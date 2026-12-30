// Every text shown has its English version, and no translation is left unused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');
const i18n = read('public/i18n.js');
const EN = new Function(`${i18n.slice(i18n.indexOf('const EN = {'))};return EN`)();
const pages = [read('public/app.js'), read('public/pc.js')];
const html = read('public/index.html') + read('public/pc.html');
const server = fs.readdirSync(path.join(ROOT, 'server')).filter((f) => f !== 'mock.js').map((f) => read(`server/${f}`)).join('\n');

const STRING = `'(?:[^'\\\\\\n]|\\\\.)*'|"(?:[^"\\\\\\n]|\\\\.)*"`;
const strings = (code, before) => [...code.matchAll(new RegExp(`${before}(${STRING})`, 'g'))].map((m) => new Function(`return ${m[1]}`)());
const PATTERNS = [/^Client League : /, /^(\w+) invalide$/, /^Erreur/, /^Échec : /]; // translated by i18n.js itself
const missing = (texts) => texts.filter((s) => !(s in EN) && !PATTERNS.some((p) => p.test(s)));

test('texts of the pages are translated', () => {
  assert.deepEqual(missing(pages.flatMap((code) => strings(code, '\\bt\\(\\s*'))), []);
  const tags = [...html.matchAll(/<[^>]*data-i18n[^>]*>([^<]*)/g)];
  assert.deepEqual(missing(tags.map((m) => m[1].trim().replace(/\s+/g, ' ')).filter(Boolean)), []);
  assert.deepEqual(missing(tags.flatMap((m) => [...m[0].matchAll(/(?:title|aria-label)="([^"]+)"/g)].map((a) => a[1]))), []);
});

test('messages sent by the server are translated', () => {
  const never = ['requête trop grande', 'introuvable']; // never displayed
  const sent = strings(server, '(?:HttpError\\(\\d+, |\\berror: |onFail\\(|launchFailed\\(|SIGN_IN = )');
  assert.deepEqual(missing(sent).filter((s) => !never.includes(s)), []);
});

test('no unused translation', () => {
  const used = [...pages, html, server].join('\n').replace(/\\'/g, "'").replace(/\s+/g, ' ');
  assert.deepEqual(Object.keys(EN).filter((k) => !used.includes(k)), []);
});
