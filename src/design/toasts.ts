/**
 * The toast stack.
 *
 * One line at a time was fine when a person did one thing at a time; an agent editing alongside them
 * can say several things in a second, and the old single element meant each message wiped the one
 * before it. These stack, the same message twice becomes one line with a count, and the oldest gives
 * way when there are too many to read.
 */
export type NoticeKind = 'agent' | 'system';
export type Toast = {id: number; message: string; count: number; at: number; undo?: string; notice?: boolean; kind?: 'toast' | NoticeKind; moreCount?: number};
export type WaitingNotice = {message: string; kind: NoticeKind; moreCount?: number};
export type NoticeQueue = {system: string[]; agent: WaitingNotice[]; overflow: number};

export function emptyNoticeQueue(): NoticeQueue {
  return {system: [], agent: [], overflow: 0};
}

/** Long enough to read a sentence, short enough not to sit over the work. */
export const TOAST_LIFE = 4_200;
/** However long the line, it does not sit over the work for good. */
export const TOAST_LIFE_MAX = 10_000;
/** Time to read a line to its end: a short one keeps TOAST_LIFE, a long one gets more, and one with Undo a little
 *  more again, to be reached. */
export function toastLife(message: string, undo = false): number {
  return Math.min(TOAST_LIFE_MAX, Math.max(TOAST_LIFE, 1_400 + [...message].length * 70) + (undo ? 1_800 : 0));
}
/** More than this and nobody reads any of them. */
export const TOAST_MAX = 3;

function enqueueNotice(queue: NoticeQueue, message: string, kind: NoticeKind): NoticeQueue {
  const text = message.trim();
  if (!text) return queue;
  if (kind === 'system') return {...queue, system: [...queue.system, text]};
  if (queue.agent.length < TOAST_MAX) return {...queue, agent: [...queue.agent, {message: text, kind: 'agent'}]};
  return {...queue, overflow: queue.overflow + 1};
}

function returnToWait(queue: NoticeQueue, item: Toast): NoticeQueue {
  if (item.kind === 'agent') {
    if (item.moreCount) return {...queue, overflow: queue.overflow + item.moreCount};
    const nextAgent: WaitingNotice[] = [{message: item.message, kind: 'agent'}, ...queue.agent];
    let overflow = queue.overflow;
    while (nextAgent.length > TOAST_MAX) {
      const folded = nextAgent.pop()!;
      overflow += folded.moreCount ?? 1;
    }
    return {...queue, agent: nextAgent, overflow};
  }
  return {...queue, system: [item.message, ...queue.system]};
}

function findLastIndex<T>(list: readonly T[], match: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return i;
  return -1;
}

/** Moves every visible notice back to wait and clears the screen while the allow dialog is open. */
export function pauseForAsk(list: readonly Toast[], queue: NoticeQueue): {toasts: Toast[]; queue: NoticeQueue} {
  let nextQueue = queue;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].notice) nextQueue = returnToWait(nextQueue, list[i]);
  }
  return {toasts: [], queue: nextQueue};
}

/** Adds a person toast; if all three lines hold notices, the newest agent notice returns to wait and shows in full later. */
export function addPersonToast(
  list: readonly Toast[],
  queue: NoticeQueue,
  message: string,
  now: number,
  nextId: number,
  o: {undo?: string} = {},
): {toasts: Toast[]; queue: NoticeQueue} {
  const text = message.trim();
  let next = expireToasts(list, now);
  if (!text) return {toasts: next, queue};
  const existing = next.findIndex(t => !t.notice && t.message === text);
  if (existing >= 0) {
    const {undo: _old, ...kept} = next[existing];
    const bumped: Toast = {...kept, count: next[existing].count + 1, at: now, ...(o.undo ? {undo: o.undo} : {})};
    return {toasts: [...next.slice(0, existing), ...next.slice(existing + 1), bumped], queue};
  }
  next = [...next, {id: nextId, message: text, count: 1, at: now, kind: 'toast', ...(o.undo ? {undo: o.undo} : {})}];
  let nextQueue = queue;
  while (next.length > TOAST_MAX) {
    const agentAt = findLastIndex(next, t => t.kind === 'agent');
    if (agentAt >= 0) {
      const [bumped] = next.splice(agentAt, 1);
      nextQueue = returnToWait(nextQueue, bumped);
      continue;
    }
    const prior = next.slice(0, -1);
    const toastAt = prior.findIndex(t => !t.notice);
    if (toastAt >= 0) {
      next.splice(toastAt, 1);
      continue;
    }
    const noticeAt = findLastIndex(prior, t => !!t.notice);
    const [bumped] = next.splice(noticeAt >= 0 ? noticeAt : 0, 1);
    if (bumped.notice) nextQueue = returnToWait(nextQueue, bumped);
  }
  return {toasts: next, queue: nextQueue};
}

/** Adds an agent or system/save-failure notice: waits behind the allow dialog and never pushes out a person toast (or a system notice). */
export function addNotice(
  list: readonly Toast[],
  queue: NoticeQueue,
  message: string,
  kind: NoticeKind,
  now: number,
  nextId: number,
  paused: boolean,
): {toasts: Toast[]; queue: NoticeQueue} {
  const text = message.trim();
  if (!text) return {toasts: [...list], queue};
  if (paused) {
    const held = pauseForAsk(list, queue);
    return {toasts: held.toasts, queue: enqueueNotice(held.queue, text, kind)};
  }
  let next = expireToasts(list, now);
  let nextQueue = queue;
  if (kind === 'system') {
    const existing = next.findIndex(t => t.kind === 'system' && t.message === text);
    if (existing >= 0) {
      const bumped: Toast = {...next[existing], count: next[existing].count + 1, at: now};
      return {toasts: [...next.slice(0, existing), ...next.slice(existing + 1), bumped], queue: nextQueue};
    }
    if (next.length < TOAST_MAX) {
      return {toasts: [...next, {id: nextId, message: text, count: 1, at: now, notice: true, kind: 'system'}], queue: nextQueue};
    }
    const agentAt = findLastIndex(next, t => t.kind === 'agent');
    if (agentAt >= 0) {
      const [bumped] = next.splice(agentAt, 1);
      nextQueue = returnToWait(nextQueue, bumped);
      return {toasts: [...next, {id: nextId, message: text, count: 1, at: now, notice: true, kind: 'system'}], queue: nextQueue};
    }
    const toastAt = next.findIndex(t => !t.notice);
    if (toastAt >= 0) {
      next.splice(toastAt, 1);
      return {toasts: [...next, {id: nextId, message: text, count: 1, at: now, notice: true, kind: 'system'}], queue: nextQueue};
    }
    return {toasts: next, queue: enqueueNotice(nextQueue, text, 'system')};
  }
  if (!nextQueue.system.length && !nextQueue.agent.length && nextQueue.overflow === 0) {
    const existing = next.findIndex(t => t.kind === 'agent' && !t.moreCount && t.message === text);
    if (existing >= 0) {
      const bumped: Toast = {...next[existing], count: next[existing].count + 1, at: now};
      return {toasts: [...next.slice(0, existing), ...next.slice(existing + 1), bumped], queue: nextQueue};
    }
    if (next.length < TOAST_MAX) {
      return {toasts: [...next, {id: nextId, message: text, count: 1, at: now, notice: true, kind: 'agent'}], queue: nextQueue};
    }
  }
  return {toasts: next, queue: enqueueNotice(nextQueue, text, 'agent')};
}

/** Promotes waiting notices into free lines with a fresh life when the allow dialog is not open. */
export function flushNotices(
  list: readonly Toast[],
  queue: NoticeQueue,
  now: number,
  allocId: () => number,
  formatMore: (count: number) => string,
  paused: boolean,
): {toasts: Toast[]; queue: NoticeQueue} {
  if (paused) return pauseForAsk(list, queue);
  const next = expireToasts(list, now);
  const system = [...queue.system];
  const agent = [...queue.agent];
  let overflow = queue.overflow;
  while (next.length < TOAST_MAX) {
    if (system.length) {
      const message = system.shift()!;
      next.push({id: allocId(), message, count: 1, at: now, notice: true, kind: 'system'});
    } else if (agent.length) {
      const item = agent.shift()!;
      next.push({id: allocId(), message: item.message, count: 1, at: now, notice: true, kind: 'agent', ...(item.moreCount ? {moreCount: item.moreCount} : {})});
    } else if (overflow > 0) {
      const count = overflow;
      overflow = 0;
      next.push({id: allocId(), message: formatMore(count), count: 1, at: now, notice: true, kind: 'agent', moreCount: count});
    } else break;
  }
  return {toasts: next, queue: {system, agent, overflow}};
}

/**
 * Adds a message. Repeating what is already on screen bumps a count instead of pushing a duplicate —
 * "Deleted" three times is one line saying so, not three lines saying it. The line's Undo is the newest one's, or none
 * when the newest recorded nothing: an older change is never offered under a newer line.
 */
export function pushToast(list: readonly Toast[], message: string, now: number, nextId: number, o: {undo?: string; notice?: boolean} = {}): Toast[] {
  const text = message.trim();
  if (!text) return [...list];
  const existing = list.findIndex(t => t.message === text);
  if (existing >= 0) {
    const {undo: _old, ...kept} = list[existing];
    const bumped: Toast = {...kept, count: list[existing].count + 1, at: now, ...(o.undo ? {undo: o.undo} : {}), ...(kept.notice || o.notice ? {notice: true} : {})};
    return [...list.slice(0, existing), ...list.slice(existing + 1), bumped];
  }
  const next: Toast[] = [...list, {id: nextId, message: text, count: 1, at: now, ...(o.undo ? {undo: o.undo} : {}), ...(o.notice ? {notice: true} : {})}];
  while (next.length > TOAST_MAX) {
    const drop = next.findIndex(t => !t.notice);
    next.splice(drop >= 0 ? drop : 0, 1);
  }
  return next;
}

/** Takes Undo off every line whose change is not `last`: once history moves past a change, its button does not come back. */
export function settleUndo(list: readonly Toast[], last: string): Toast[] {
  return list.map(t => (t.undo && t.undo !== last ? (({undo: _gone, ...rest}) => rest)(t) : t));
}

/** Drops what has had its time. A bumped message gets its time back. Notices stay while held (e.g. over an allow dialog). */
export function expireToasts(list: readonly Toast[], now: number, holdNotices = false): Toast[] {
  return list.filter(t => (holdNotices && t.notice) || now - t.at < toastLife(t.message, !!t.undo));
}

export function dismissToast(list: readonly Toast[], id: number): Toast[] {
  return list.filter(t => t.id !== id);
}

/** When the stack next needs sweeping, or 0 when there is nothing waiting. */
export function nextExpiry(list: readonly Toast[], now: number, holdNotices = false): number {
  const expiring = holdNotices ? list.filter(t => !t.notice) : list;
  if (!expiring.length) return 0;
  return Math.max(0, Math.min(...expiring.map(t => t.at + toastLife(t.message, !!t.undo) - now)));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The stack as the page draws it. `undo` is the change that is last now: a toast made for that change offers Undo,
 * which is the same single step as the shortcut, and one made for an earlier change does not, since pressing it
 * would take back a change it does not name. The line itself is a button that puts it away, beside Undo, so the keyboard
 * reaches both.
 */
export function toastHtml(list: readonly Toast[], o: {undo?: string; ko?: boolean} = {}): string {
  return list
    .map(t => {
      const undo = !!t.undo && t.undo === o.undo;
      return `<div class="toast ui-toast${undo ? ' ui-toast-undo' : ''}" data-toast="${t.id}"><button type="button" class="ui-toast-text toast-dismiss" data-tip="${o.ko ? '닫기' : 'Dismiss'}">${esc(t.message)}</button>${t.count > 1 ? `<span class="ui-toast-count">×${t.count}</span>` : ''}${undo ? `<button type="button" class="ui-btn ui-btn-quiet toast-undo" data-action="undo" data-undo-for="${esc(t.undo!)}">${o.ko ? '되돌리기' : 'Undo'}</button>` : ''}</div>`;
    })
    .join('');
}
