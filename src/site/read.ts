// Stub: today's import engine, fed a fetched page as if it were a local file. The site reader replaces it.
import {refusal, type Dispatch} from '../agent/dispatch';
import {decode, elements, metadata} from '../import/document';
import {IMPORT_HTML, type ImportTarget, type PreparedDocument} from '../import/html';
import {resolvePage} from '../import/page';
import {ImportFiles, References} from '../import/references';
import {siteCard, type SiteCard} from './card';
import {openSite, type Purpose, type SiteTransport} from './native';

export type SiteOrigin = {address: string; finalAddress: string; fetchedAt: string; kind: 'other-site'};
export type SiteIssue = {address: string; code: string; kind?: string};
export type SiteReport = {notFetched: Record<string, number>; scripts: {external: number; inline: number; handlers: number}; fetched: {stylesheets: number; files: number; bytes: number}; issues: SiteIssue[]; overflow: number};
export type SiteProgress = {step: string};
export type PreparedSite = {purpose: Purpose; origin: SiteOrigin; document: PreparedDocument; page: string; sheets: {url: string; text: string}[]; report: SiteReport; transport: SiteTransport};

export async function prepareSite(address: string, purpose: Purpose, dispatch: Dispatch | undefined, _options: {onProgress?: (p: SiteProgress) => void} = {}): Promise<PreparedSite> {
  if (!dispatch || refusal(dispatch, IMPORT_HTML)) throw 'person_only';
  const {page, transport} = await openSite(address, purpose);
  const {text, encoding} = decode(page.body, 'html');
  const nodes = elements(text);
  const refs = new References(new ImportFiles(), () => undefined);
  const html = await resolvePage(text, nodes, refs, encoding);
  return {purpose, page: text, sheets: [], transport,
    report: {notFetched: {}, scripts: {external: 0, inline: 0, handlers: 0}, fetched: {stylesheets: 0, files: 0, bytes: 0}, issues: [], overflow: 0},
    origin: {address: page.address, finalAddress: page.finalAddress, fetchedAt: '', kind: 'other-site'},
    document: {file: '', bytes: 0, title: metadata(nodes).name, html, names: refs.names, files: refs.files}};
}

export async function readSite(address: string, dispatch: Dispatch | undefined) {
  const site = await prepareSite(address, 'read', dispatch);
  return {card: siteCard({page: site.page, sheets: [], address, finalAddress: address, readAt: ''}) as SiteCard, origin: site.origin, report: site.report};
}

export async function keepSiteCard(_card: SiteCard, dispatch: Dispatch | undefined) {
  if (!dispatch) throw 'person_only';
}

export async function landSite(_site: PreparedSite, dispatch: Dispatch | undefined, _target: ImportTarget): Promise<{page: {id: string; name: string}; origin: SiteOrigin; files: {count: number; bytes: number}}> {
  if (!dispatch || refusal(dispatch, IMPORT_HTML)) throw 'person_only';
  throw 'unbuilt';
}
