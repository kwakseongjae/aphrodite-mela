/** Lucide placeholder; hydrated by createIcons() after every render. */
export const icon=(name:string,cls='')=>`<i data-lucide="${name}" class="${cls}" aria-hidden="true"></i>`;
/** The current choice in a menu (0.3-N5): one green check at the row's right edge; its row carries ui-checkable, which keeps the room. */
export const checkMark=(extra='')=>icon('check',`ui-icon ui-check-mark${extra?' '+extra:''}`);
