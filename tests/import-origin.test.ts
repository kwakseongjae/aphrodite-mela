/**
 * 0.3-L2a fix 1 (B8 L4): where a page came from is a note beside the design. A board file whose note
 * this version cannot read, or whose names point outside what was brought in, opens without that note.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject, parseProject} from '../src/model';

const withOrigin = (origin: unknown) => {
  const p = initialProject() as any;
  p.pages[0].importOrigin = origin;
  return JSON.stringify(p);
};
const opened = (origin: unknown) => parseProject(withOrigin(origin), 'en').pages[0].importOrigin;

test('a readable origin is kept as it is', () => {
  const origin = {file: 'spring.html', folder: '봄 시즌', via: 'pick', at: '2026-12-01T09:00:00Z', files: ['img/hero.png', 'brand.css']};
  assert.deepEqual(opened(origin), origin);
  assert.deepEqual(opened({file: 'a.html', unknown: 1}), {file: 'a.html'}, 'a key it does not know is left out');
});

test('a board whose origin cannot be read opens, without that origin', () => {
  const cases: [string, unknown][] = [
    ['empty file', {file: ''}],
    ['absolute path', {file: '/Users/me/a.html'}],
    ['UNC path', {file: '\\\\server\\a.html'}],
    ['drive letter', {file: 'C:/Users/me/Desktop/a.html'}],
    ['drive letter, lower case', {file: 'c:a.html'}],
    ['home folder', {file: '~/Documents/a.html'}],
    ['folder in the file name', {file: 'sub/a.html'}],
    ['parent folder', {file: '../../etc/passwd'}],
    ['NUL', {file: 'a\u0000.html'}],
    ['right-to-left override', {file: 'invoice\u202Elmth.exe'}],
    ['isolate', {file: 'a\u2066.html'}],
    ['too long', {file: 'a'.repeat(261)}],
    ['folder as a path', {file: 'a.html', folder: '/Users/me'}],
    ['folder with a drive', {file: 'a.html', folder: 'D:'}],
    ['via this version does not know', {file: 'a.html', via: 'agent'}],
    ['via of a later version', {file: 'a.html', via: 'address'}],
    ['at too long', {file: 'a.html', at: 'x'.repeat(41)}],
    ['too many files', {file: 'a.html', files: Array.from({length: 501}, (_, i) => `f${i}.png`)}],
    ['a file from the root', {file: 'a.html', files: ['/etc/hosts']}],
    ['a file from home', {file: 'a.html', files: ['~/.ssh/id_rsa']}],
    ['null', null],
    ['a list', ['a.html']],
    ['a string', 'a.html'],
  ];
  for (const [what, origin] of cases) {
    let board;
    assert.doesNotThrow(() => { board = parseProject(withOrigin(origin), 'en'); }, `${what}: the board opens`);
    assert.equal((board as any).pages[0].importOrigin, undefined, `${what}: without that origin`);
    assert.equal((board as any).pages.length, initialProject().pages.length, `${what}: with every page`);
  }
});

test('the edges that stay: 260 characters, 500 files, a folder inside what was brought in', () => {
  assert.equal(opened({file: 'a'.repeat(255) + '.html'})?.file.length, 260);
  assert.equal(opened({file: 'a.html', files: Array.from({length: 500}, (_, i) => `f${i}.png`)})?.files?.length, 500);
  assert.deepEqual(opened({file: 'a.html', files: ['assets/img/a.png']})?.files, ['assets/img/a.png']);
});
