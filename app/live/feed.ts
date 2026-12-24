// The one feed of the live pages: the overview of the server, and how up to date it is. It runs while a live page is open.
import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import type { Message, Status } from './types';

const SILENCE = 15_000; // without a message for so long, the connection is lost
const RETRY = 2000;

@Injectable({ providedIn: 'root' })
export class Feed {
  /** The last message received: kept when the connection is lost. */
  readonly message = signal<Message | null>(null);
  readonly state = signal<Status | 'connecting' | 'disconnected'>('connecting');
  /** That of the last read that the server has told: kept whatever comes after, also once the feed has stopped. */
  readonly readAt = signal<number | null>(null);
  /** Set at each message and each new try: what depends on the day is written again without a message. */
  readonly now = signal(Date.now());
  private source?: EventSource;
  private timer?: ReturnType<typeof setTimeout>;
  private pages = 0;

  join(page: DestroyRef): void {
    if (!this.pages++ && !this.source) this.open();
    page.onDestroy(() => {
      this.pages -= 1;
      // The next live page is made right after this one is destroyed: only then is it known whether the reader has left.
      queueMicrotask(() => this.pages || this.stop());
    });
  }

  private open(): void {
    this.source = new EventSource('/api/overview');
    this.source.onmessage = ({ data }) => {
      const message: Message = JSON.parse(data);
      this.message.set(message);
      if (message.readAt) this.readAt.set(message.readAt);
      this.state.set(message.status);
      this.expect();
    };
    // Also after an answer on which the browser would give up: the feed always tries again by itself.
    this.source.onerror = () => this.lose();
    this.expect();
  }

  private expect(): void {
    this.now.set(Date.now());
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
    this.message.set(null);
    this.state.set('connecting');
  }
}

/** For the constructor of a live page. The site is written without a server: the feed starts in the browser only. */
export function useFeed(): Feed {
  const feed = inject(Feed);
  if (isPlatformBrowser(inject(PLATFORM_ID))) feed.join(inject(DestroyRef));
  return feed;
}
