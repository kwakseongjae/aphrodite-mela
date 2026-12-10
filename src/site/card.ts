// Stub: the card's shape with nothing read into it. The card reader replaces it.
export const CARD_SCHEMA = 'aphrodite.site-card/1';
export const MAX_CARD_BYTES = 16 * 1024;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SiteCard = {schema: typeof CARD_SCHEMA; identity: {address: string; title: {value: string | null}}} & Record<string, any>;
export type CardInput = {page: string; sheets: {url: string; text: string}[]; address: string; finalAddress: string; readAt: string};
export function siteCard(input: CardInput): SiteCard {
  return {schema: CARD_SCHEMA, identity: {address: input.address, title: {value: null}}};
}
