/**
 * A check presses a page only once the pointer it moved there has reached the page, as a person's pointer always has.
 * Measured 2026-12-02 (0.3-N4 fix 6), installed Chrome: of 40 presses sent the moment a page appeared or was entered, 25–33 went to the board
 * around it, and waiting 1–3 animation frames still lost one in a few hundred; WKWebView, the app's engine, lost 0 of 120, and main loses the same in Chrome.
 * Nothing here waits for time or presses twice: the press that follows is still one press that must count exactly once.
 */

/** What a page under test runs so that it says when the pointer is over it. */
export const reportPointer = "addEventListener('pointermove',()=>parent.postMessage({pointerIn:true},'*'),true);";

/** Moves the pointer to p, a pixel back and forth, until the page has said it is there; `seen` counts the page's pointerIn messages so far. */
export async function pointerReached(move, seen, p, tries = 60) {
  const before = await seen();
  for (let k = 0; k < tries; k++) {
    await move(p.x + (k % 2), p.y);
    if ((await seen()) > before) return;
  }
  throw new Error('the pointer never reached the page');
}
