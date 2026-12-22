import type {Block, BlockKind, Page} from '../model';
import type {Language} from '../i18n';
import {collectionRows} from '../design/collection';
import {decorationCopy} from '../design/decoration-copy';
import {defaultPlanningText} from '../pattern-render';
import {isFreePage} from '../free-page';
import {framePresets, frameWidth, type FrameLayout} from './space';
import {icon} from '../design/icon';
import {esc} from '../html';
import {word, type WordKey} from '../ui/words';

/** What a block is called on screen. The catalogue's own names (src/model.ts) stay the agents'. */
export function blockName(kind: BlockKind, language: Language): string { return word(`block.${kind}` as WordKey, language); }

const group = (body: string, title = '') => `<section class="ui-props-group">${title ? `<h3 class="ui-props-title">${title}</h3>` : ''}${body}</section>`;
const row = (name: string, value: string) => `<div class="ui-props-row"><span>${name}</span>${value}</div>`;

/**
 * 속성 of a page, whatever kind it is: its name, 이 페이지만 보기, its size and position, a file's format, and, for
 * a file or a page of blocks, one sentence on how it is changed (an html page is changed by asking an AI, the button at the top right). `height` is the drawn height of a page that has one of its own.
 */
export function pageCardHtml(page: Page, frame: FrameLayout | undefined, height: number, l: Language): string {
  const t = (key: WordKey) => esc(word(key, l)), media = page.media, preset = framePresets.find(o => o.id === frame?.preset), size = (n: string) => `<strong>${n}</strong>`;
  const wide = media || !preset || !frame ? size(String(media?.width ?? (frame ? frameWidth(frame) : ''))) : `<button type="button" class="ui-btn ui-btn-secondary" data-pop="frame-width" data-frame-preset="${esc(page.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${t('item.width')} · ${esc(l === 'ko' ? preset.ko : preset.en)}" data-tip="${esc(l === 'ko' ? preset.ko : preset.en)}"><span data-tip="${t('item.width')}">W</span><strong>${frameWidth(frame)}</strong>${icon('chevron-down', 'ui-icon ui-icon-xs ui-props-caret')}</button>`;
  const letter = (mark: string, name: string, value: string) => `<div class="ui-props-row"><span data-tip="${name}" aria-label="${name}">${mark}</span>${value}</div>`, pair = (a: string, b: string) => `<div class="ui-props-pair">${a}${b}</div>`;
  const place = (frame ? pair(letter('X', 'X', size(String(Math.round(frame.x)))), letter('Y', 'Y', size(String(Math.round(frame.y))))) : '') + pair(media || !preset || !frame ? letter('W', t('item.width'), wide) : wide, letter('H', t('item.height'), size(media ? String(media.height) : isFreePage(page) ? String(height) : t('item.fits'))));
  const file = media ? group(row(t('item.format'), size(esc((media.mime.split('/')[1] ?? '').toUpperCase()))) + (media.duration ? row(t('item.length'), size(`${Math.floor(media.duration / 60)}:${String(Math.round(media.duration % 60)).padStart(2, '0')}`)) : ''), t('item.file')) : '';
  return `<div class="ui-props ui-card-page">${group(`<h2 class="ui-props-name">${esc(page.name)}</h2><button type="button" class="ui-btn ui-btn-secondary" data-action="page-view" data-id="${esc(page.id)}"><span>${t('frame.seeThisPageOnItsOwn')}</span></button>`)}${group(place, t('item.sizePlace'))}${file}${isFreePage(page) ? '' : `<p class="ui-help">${t(media ? 'item.mediaWhy' : 'msg.pickToEdit')}</p>`}</div>`;
}

/** 속성 of a block on an old section page: its words, its pictures, and its place among the others. `content` is the page's own language: what the page writes where a block says nothing. */
export function blockCardHtml(b: Block, page: Page, l: Language, content: Language = 'en'): string {
  const t = (key: WordKey) => esc(word(key, l)), brand = b.kind === 'navigation' || b.kind === 'footer', own = decorationCopy[content], calendar = b.options?.media === 'calendar';
  const tool = (attrs: string, name: string, key: WordKey, off = false) => `<button type="button" class="ui-icon-btn" ${attrs} aria-label="${t(key)}" data-tip="${t(key)}"${off ? ' disabled' : ''}>${icon(name, 'ui-icon ui-icon-sm')}</button>`;
  const area = (name: WordKey, attrs: string, value: string, rows: number) => `<label class="ui-label">${t(name)}<textarea class="ui-textarea" ${attrs} rows="${rows}" autocomplete="off">${esc(value)}</textarea></label>`;
  const line = (name: WordKey, attrs: string, value: string) => `<label class="ui-label">${t(name)}<input class="ui-input" ${attrs} autocomplete="off" value="${esc(value)}"></label>`;
  const words = [
    b.kind === 'hero' ? line('block.field.eyebrow', `data-field="eyebrow" maxlength="200" placeholder="${b.eyebrow === undefined ? esc(own.eyebrow) : ''}"`, b.eyebrow ?? '') : '',
    area(brand ? 'block.field.brand' : 'block.field.title', 'data-field="title"', b.title, 2),
    b.kind === 'products' ? area('block.field.description', 'data-field="description" maxlength="2000"', b.description ?? '', 2) : '',
    b.kind === 'frame' ? '' : area('block.field.text', 'data-field="text"', b.text, b.text.includes('\n') ? 5 : 3) + (b.text.includes('|') ? `<p class="ui-help">${t('block.rows')}</p>` : '') + line('block.field.label', 'data-field="label"', b.label),
    b.kind === 'hero' && calendar ? area('block.field.schedule', 'data-kit-option="mediaText"', b.options!.mediaText ?? defaultPlanningText, 5) : '',
    b.kind === 'hero' && (calendar || !b.image) ? line('block.field.caption', `data-kit-option="placeholder" maxlength="200" placeholder="${b.options?.placeholder === undefined ? esc(calendar ? own.calendar : own.image) : ''}"`, b.options?.placeholder ?? '') : '',
  ].join('');
  const picture = (src: string, name: string, actions: string) => `<div class="ui-props-picture">${src ? `<img src="${esc(src)}" alt="">` : `<span aria-hidden="true">${icon('image', 'ui-icon ui-icon-sm')}</span>`}${name ? `<span class="ui-row-name">${esc(name)}</span>` : ''}${actions}</div>`;
  const change = (attrs: string) => `<button type="button" class="ui-btn ui-btn-secondary" ${attrs}>${t('block.changePicture')}</button>`;
  const pictures = b.kind === 'hero' && !calendar ? picture(b.image, '', change('data-action="block-image"'))
    : b.kind === 'products' ? collectionRows(b).slice(0, 30).map(r => picture(r.image, r.title, change(`data-action="collection-image" data-index="${r.index}"`) + (r.image ? `<button type="button" class="ui-icon-btn" data-action="collection-image-clear" data-index="${r.index}" aria-label="${t('block.clearPicture')} ${esc(r.title)}" data-tip="${t('block.clearPicture')}">${icon('x', 'ui-icon ui-icon-sm')}</button>` : ''))).join('') : '';
  return `<div class="ui-props"><div class="ui-props-head"><h2 class="ui-props-name">${esc(blockName(b.kind, l))}</h2>${tool('data-action="move-up"', 'arrow-up', 'block.up', page.blocks[0]?.id === b.id)}${tool('data-action="move-down"', 'arrow-down', 'block.down', page.blocks.at(-1)?.id === b.id)}${tool('data-action="duplicate-block"', 'copy', 'block.duplicate')}${tool('data-action="delete-block"', 'trash-2', 'block.delete')}</div>${group(words)}${pictures ? group(pictures, t('block.pictures')) : ''}</div>`;
}
