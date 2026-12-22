/** What verify:theme reads in one theme: the section page's colours, the free pages' pixels, the document of a page on its own, the section page's HTML and the app's paper. */
export type ThemeRead={design:string[];frames:string[];alone:string|null;code:string|null;paper:string};
export function sameInBothThemes(seen:{light:ThemeRead;dark:ThemeRead}):void;
