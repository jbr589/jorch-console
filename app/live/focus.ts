// An update does not take the focus from the reader: it stays on its link when the entry moves, and goes to another link of
// the same session when the entry changes group; it stays on its summary, the only one there is. For the constructor of a live page.
import { DOCUMENT } from '@angular/common';
import { ElementRef, Signal, afterEveryRender, computed, inject } from '@angular/core';
import type { Feed } from './feed';
import type { Message } from './types';

/** The messages of `feed`, for the page to write its lists from: the link or the summary that holds the focus is noted before. */
export function messageKeepingFocus(feed: Feed): Signal<Message | null> {
  const document = inject(DOCUMENT);
  const host: HTMLElement = inject(ElementRef).nativeElement;
  let held: HTMLElement | null = null;
  // After every rendering: a list may take two to show a message.
  afterEveryRender(() => {
    if (!held || held === document.activeElement) return;
    const next = held.isConnected || !(held instanceof HTMLAnchorElement) ? held
      : [...host.querySelectorAll('a')].find((one) => one.pathname === (held as HTMLAnchorElement).pathname);
    next?.focus({ preventScroll: true });
  });
  return computed(() => {
    const message = feed.message();
    const active = document.activeElement as HTMLElement | null;
    held = active && ['A', 'SUMMARY'].includes(active.tagName) && host.contains(active) ? active : null;
    // Forgotten once the message is written, or the focus would come back to a reader who has left the link.
    queueMicrotask(() => (held = null));
    return message;
  });
}
