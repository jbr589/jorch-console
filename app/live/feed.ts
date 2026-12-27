// The one feed of the live pages: the overview of the server, and how up to date it is. It runs while a live page is open.
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { DestroyRef, Injectable, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import type { Message, Overview, Status } from './types';
import { waiting } from './waiting';

const SILENCE = 15_000; // without a message for so long, the connection is lost
const RETRY = 2000;

@Injectable({ providedIn: 'root' })
export class Feed {
  /** The last message received, whole: kept when the connection is lost, and when the reader leaves the live pages. */
  readonly message = signal<(Message & { overview: Overview | null }) | null>(null);
  readonly state = signal<Status | 'connecting' | 'disconnected' | 'out-of-date'>('connecting');
  /** That of the last read that the server has told: kept whatever comes after, also once the feed has stopped. */
  readonly readAt = signal<number | null>(null);
  /** Set at each message and each new try: what depends on the day is written again without a message. By the clock of the server. */
  readonly now = signal(Date.now());
  /** How far the clock of the server is ahead of that of the browser, at the last message that told it. */
  private ahead = 0;
  private source?: EventSource;
  /** The last overview received, taken or not: a message leaves out the one of the message before. */
  private overview: Overview | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private pages = 0;
  private readonly site = inject(DOCUMENT).querySelector('script[src^="main-"]')?.getAttribute('src');
  /** The built site is not the one of this page: kept until a message names its own again. */
  private outOfDate = false;

  constructor() {
    // A number that may be out of date is not given.
    effect(() => waiting.set((this.state() === 'live' && this.message()?.overview?.waiting.length) || 0));
  }

  join(page: DestroyRef): void {
    if (!this.pages++ && !this.source) this.open();
    page.onDestroy(() => {
      this.pages -= 1;
      // The next live page is made right after this one is destroyed: only then is it known whether the reader has left.
      queueMicrotask(() => this.pages || this.stop());
    });
  }

  private open(): void {
    this.source = new EventSource('/api/overview?changes');
    this.source.onmessage = ({ data }) => {
      const received: Message = JSON.parse(data);
      // Also from a message that the page does not take.
      if (received.now !== undefined) this.ahead = received.now - Date.now();
      // Before the name of the site is looked at: a page out of date has to know it too.
      if (received.overview !== undefined) this.overview = received.overview;
      const message = { ...received, overview: this.overview };
      // A name that is not known, as during a build, changes nothing.
      if (message.site && this.site) this.outOfDate = message.site !== this.site;
      if (this.outOfDate) {
        // Not taken: this page may not know what the server says now.
        this.state.set('out-of-date');
        this.expect();
        return;
      }
      this.message.set(message);
      if (message.readAt) this.readAt.set(message.readAt);
      this.state.set(message.status);
      this.expect();
    };
    // Also after an answer on which the browser would give up: the feed always tries again by itself.
    this.source.onerror = () => this.lose();
    this.expect();
  }

  /** The time of the server, as far as it is known: times come from its machine. */
  clock(): number {
    return Date.now() + this.ahead;
  }

  private expect(): void {
    this.now.set(this.clock());
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lose(), SILENCE);
  }

  private lose(): void {
    this.source!.close();
    this.state.set('disconnected');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.open(), RETRY);
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.source?.close();
    this.source = undefined;
    this.state.set('connecting');
  }
}

/** For the constructor of a live page. The site is written without a server: the feed starts in the browser only. */
export function useFeed(): Feed {
  const feed = inject(Feed);
  if (isPlatformBrowser(inject(PLATFORM_ID))) feed.join(inject(DestroyRef));
  return feed;
}
