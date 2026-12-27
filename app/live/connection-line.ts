// The line of the connection, on every live page: its state, the time of the last read, and what to do. What a page puts inside
// this element is above the line, and stays in view with it.
import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, afterRenderEffect, computed, inject } from '@angular/core';
import { LIVE_MARKS } from '../concepts/marks';
import { StatePill } from '../ui/state-pill';
import { Feed } from './feed';
import { time } from './time';

const TO_DO = {
  connecting: 'Wait for the first message of the server.',
  live: '', // it asks for nothing
  disconnected: 'Start the server with npm start: the page connects again by itself.',
  'needs-recovery': 'Run a jorch command: it repairs the registry.',
  'no-registry': 'Start jorch on a repository, or start the server with JORCH_STATE_DIR set to the folder of its registry.',
  unreadable: 'Read the error in the terminal of the server, then repair the registry or its permissions.',
  busy: 'Close the other program that keeps the registry locked, such as a database browser.',
  'out-of-date': 'Reload this page.',
};

@Component({
  selector: 'jc-connection',
  imports: [StatePill],
  template: `
    <ng-content />
    <p>
      <span jcStatePill [tone]="mark()[1]" [glyph]="mark()[0]" [word]="mark()[2]"></span>&ngsp;
      <span>Last read: {{ readAt() }}</span>&ngsp;
      <span>{{ toDo() }}</span>
    </p>
    <!-- Only this is announced: it changes with the connection, not with each message. -->
    <div class="sr-only" role="status">{{ mark()[2] }}. {{ toDo() }}</div>
  `,
  // It stays in view under the bar, and hides what scrolls under it.
  styles: `
    :host { display: block; position: sticky; top: var(--bar-h); z-index: 50; background: var(--bg); }
    p { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; margin-block: var(--line-gap, .5rem) .5rem; padding-block: var(--line-pad, .5rem); color: var(--text-muted); font-size: var(--fs-s); }
    p span { overflow-wrap: anywhere; } /* a folder may be long */
  `,
})
export class ConnectionLine {
  private readonly feed = inject(Feed);
  protected readonly mark = computed(() => LIVE_MARKS[`connection.${this.feed.state()}`]);
  protected readonly readAt = computed(() => {
    const at = this.feed.readAt();
    return at ? time(at, this.feed.now(), true) : 'unknown';
  });
  protected readonly toDo = computed(() => {
    const state = this.feed.state();
    // A reader who comes back to the live pages has what was read. The sentence would add a row for a moment on a narrow
    // screen, and the place that Back finds again would be a row away once it goes.
    if (state === 'connecting' && this.feed.readAt()) return '';
    if (state === 'no-registry') {
      // A server of before does not say it.
      const { folder } = this.feed.message()!;
      return folder ? `Folder read: ${folder}. ${TO_DO[state]}` : TO_DO[state];
    }
    if (state !== 'other-schema') return TO_DO[state];
    const { found, known } = this.feed.message()!.schema!;
    const numbers = `The registry has schema ${found ?? 'unknown'} and the console reads schemas ${new Intl.ListFormat('en-GB').format(known.map(String))}`;
    if (found === null) return `${numbers}: repair the registry, or start the server on another one.`;
    // A number that it reads: a table or a column of that schema is missing.
    if (known.includes(found)) return `${numbers}, yet a table or a column is missing: update jorch or the console, or repair the registry.`;
    return `${numbers}: update the one that is behind.`;
  });

  // Its height is room to keep at the top, for what gets the focus or is reached by an anchor.
  constructor() {
    const root = inject(DOCUMENT).documentElement;
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    const write = () => root.style.setProperty('--line-h', `${host.offsetHeight}px`);
    // With the text of each state, in the same rendering: the observer comes a frame later, after what may scroll to an anchor.
    afterRenderEffect(() => {
      this.mark();
      this.toDo();
      write();
    });
    // And when the width changes its number of rows.
    afterNextRender(() => {
      const observer = new ResizeObserver(write);
      observer.observe(host, { box: 'border-box' });
      destroyRef.onDestroy(() => {
        observer.disconnect();
        root.style.removeProperty('--line-h');
      });
    });
  }
}
