// The read of `/api/costs`, asked again at each message of the feed, with its `ETag`. Its answer is kept when the reader leaves the
// page, as the feed keeps its message: the page is whole at once, and Back from the page of a run finds its place.
import { Injectable, signal } from '@angular/core';
import type { Costs } from '../live/types';

// A browser holds six connections to a server, one for each open tab of the console: a read may wait for ever for a free one.
const READ_LIMIT = 10_000;

@Injectable({ providedIn: 'root' })
export class CostsRead {
  readonly data = signal<Costs | null>(null);
  /** The registry could not be read at the last answer; a busy one tells nothing. */
  readonly failed = signal(false);
  readonly unanswered = signal(false);
  private etag: string | null = null; // the value of the answer shown, for the server
  private reading = false;
  private again = false;

  // One read at a time: a slow one would else hold the connections that the browser has.
  async read(): Promise<void> {
    this.again = true;
    if (this.reading) return;
    this.reading = true;
    while (this.again) {
      this.again = false;
      await this.ask();
    }
    this.reading = false;
  }

  private async ask(): Promise<void> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT);
    try {
      const headers: HeadersInit = this.etag ? { 'if-none-match': this.etag } : {};
      const response = await fetch('/api/costs', { headers, signal: limit.signal });
      this.unanswered.set(false);
      if (response.status === 304) this.failed.set(false);
      else if (response.ok) {
        this.data.set(await response.json());
        this.failed.set(false);
        // Once it is shown: the body may not come.
        this.etag = response.headers.get('etag');
      } else if ((await response.json()).status !== 'busy') this.failed.set(true);
    } catch {
      // A read that was not given up has found no server: the line of the connection says it.
      if (limit.signal.aborted) this.unanswered.set(true);
    } finally {
      clearTimeout(timer);
    }
  }
}
