/**
 * Window screenshot timing and desktop bridge reply delivery (H2, O2, O8).
 *
 * Kept pure of Tauri globals so unit tests verify frame-wait bounding, desktop reply shape,
 * and immediate 500 fallback on bridge serialization failures without a WindowServer.
 */

export const SCREENSHOT_FRAME_BOUND_MS = 100;

export type FrameWaitOptions = {
  hidden: boolean;
  raf?: (cb: () => void) => number;
  cancelRaf?: (id: number) => void;
  boundMs?: number;
};

/**
 * Waits for up to two animation frames so pending paints flush, skipping when `hidden` is true
 * and racing against a short timer when frames are withheld (covered, minimised, or another Space).
 */
export function waitForScreenshotPaint(opts: FrameWaitOptions): Promise<void> {
  if (opts.hidden) return Promise.resolve();
  const raf = opts.raf ?? (typeof requestAnimationFrame === 'function' ? cb => requestAnimationFrame(cb) : undefined);
  const cancelRaf = opts.cancelRaf ?? (typeof cancelAnimationFrame === 'function' ? id => cancelAnimationFrame(id) : () => {});
  if (!raf) return Promise.resolve();
  const boundMs = opts.boundMs ?? SCREENSHOT_FRAME_BOUND_MS;
  return new Promise<void>(resolve => {
    let done = false;
    let frameId = 0;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (frameId) cancelRaf(frameId);
      resolve();
    };
    const timer = setTimeout(finish, boundMs);
    frameId = raf(() => {
      if (done) return;
      frameId = raf(() => {
        frameId = 0;
        finish();
      });
    });
  });
}

export type ScreenshotEnv = {
  nativeDesktop: boolean;
  hidden: boolean;
  invoke: (cmd: string, args: Record<string, unknown>) => Promise<{png: string; width: number; height: number; scale: number}>;
  raf?: (cb: () => void) => number;
  cancelRaf?: (id: number) => void;
  boundMs?: number;
};

export async function takeWindowScreenshot(scale: 1 | 2, env: ScreenshotEnv): Promise<Record<string, unknown>> {
  if (!env.nativeDesktop) return {error: 'Taking a screenshot of the main window requires the desktop app.'};
  try {
    await waitForScreenshotPaint({hidden: env.hidden, raf: env.raf, cancelRaf: env.cancelRaf, boundMs: env.boundMs});
    const shot = await env.invoke('screenshot_window', {scale});
    return {ok: true, mime: 'image/png', ...shot};
  } catch (error) {
    return {error: String(error)};
  }
}

/**
 * Sends a command reply across the Tauri bridge. If serialization or IPC fails, logs the error
 * and immediately sends a 500 fallback so the loopback caller never waits out the 30 s timeout.
 */
export async function sendBridgeReply(
  id: number,
  result: Record<string, unknown>,
  invokeFn: (cmd: string, args: Record<string, unknown>) => Promise<unknown>,
  logError: (...args: unknown[]) => void = (...args) => console.error(...args),
): Promise<void> {
  try {
    await invokeFn('agent_bridge_reply', {id, result});
  } catch (error) {
    logError('agent_bridge_reply failed:', error);
    try {
      await invokeFn('agent_bridge_reply', {
        id,
        result: {error: 'Aphrodite could not send the reply to the local bridge.', status: 500},
      });
    } catch (fallbackError) {
      logError('agent_bridge_reply fallback failed:', fallbackError);
    }
  }
}
