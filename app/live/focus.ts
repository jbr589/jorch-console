// An update does not take the focus from the reader: it stays on its link, button or summary when the entry moves. When what
// has it goes, the focus goes to the same link of the same entry, a link to a session that the entry no longer has giving it to
// another link to this session; else to a title: of its entry, of another entry of its session, of its group, of the page.
// An entry is told by its `data-entry`, the session that its title names by its `data-session`, and a group is a `section`,
// named by its title. For the constructor of a live page.
import { DOCUMENT } from '@angular/common';
import { ElementRef, Signal, afterEveryRender, computed, inject } from '@angular/core';
import type { Feed } from './feed';
import type { Message } from './types';

/** Where the focus of `held` goes once the message is written; noted before it is. */
export type Place = (held: HTMLElement) => () => HTMLElement | null | undefined;

const entryOf = (element: HTMLElement) => element.closest<HTMLElement>('[data-entry]')?.dataset['entry'];
const sessionOf = (element: HTMLElement) => element.closest<HTMLElement>('[data-session]')?.dataset['session'];
const groupOf = (element: HTMLElement) => element.closest('section')?.getAttribute('aria-labelledby');
// A session is in one group besides Waiting for you: its title there is looked for first.
const waits = (entry: HTMLElement) => Number(groupOf(entry) === 'waiting');

// A title has the focus when this rule, or the banner of Sessions, has given it: the one of the page is never lost.
const HOLDS = 'a, button, summary, h2, h3, h4';

/**
 * The messages of `feed`, for the page to write its lists from: what holds the focus is noted before.
 * `place`: for a page whose entries may go to another list, or out of sight.
 */
export function messageKeepingFocus(feed: Feed, place?: Place): Signal<Message | null> {
  const document = inject(DOCUMENT);
  const host: HTMLElement = inject(ElementRef).nativeElement;
  const titleOf = (entry: HTMLElement | undefined) => entry?.querySelector<HTMLElement>('h3, h4');
  const title = (entry?: string, session?: string, group?: string | null) => {
    const all = [...host.querySelectorAll<HTMLElement>('[data-entry]')];
    // In its group only: an overdue request has the same `data-entry` in two, and a session that changes group is found below.
    const own = all.find((one) => one.dataset['entry'] === entry && groupOf(one) === group);
    const near = session === undefined ? [] : all.filter((one) => one.dataset['session'] === session)
      .sort((a, b) => waits(a) - waits(b));
    return titleOf(own) ?? titleOf(near[0]) ?? (group ? host.querySelector<HTMLElement>(`#${group}`) : null)
      ?? host.querySelector<HTMLElement>('h1');
  };
  const same: Place = (held) => {
    const [entry, session, group] = [entryOf(held), sessionOf(held), groupOf(held)];
    return () => {
      if (held.isConnected) return held;
      if (held instanceof HTMLAnchorElement) {
        const links = [...host.querySelectorAll('a')].filter((one) => one.pathname === held.pathname);
        const own = links.filter((one) => entryOf(one) === entry);
        // All the links to a row of Plans have one path, and all those on a gate: only a link to a session tells whose it is.
        const link = own[0] ?? (held.pathname.startsWith('/sessions/') ? links[0] : undefined);
        if (link) return link;
      }
      const next = title(entry, session, group);
      if (next) next.tabIndex = -1; // the next Tab goes on from there
      return next;
    };
  };
  let held: HTMLElement | null = null;
  let next: ReturnType<Place> | null = null;
  // After every rendering: a list may take two to show a message.
  afterEveryRender(() => {
    if (!held || held === document.activeElement) return;
    next?.()?.focus({ preventScroll: true });
  });
  return computed(() => {
    const message = feed.message();
    const active = document.activeElement as HTMLElement | null;
    held = active?.matches(HOLDS) && host.contains(active) ? active : null;
    next = held && (place ?? same)(held);
    // Forgotten once the message is written, or the focus would come back to a reader who has left the link.
    queueMicrotask(() => (held = null));
    return message;
  });
}
