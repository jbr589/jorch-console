// The line of the connection, on every live page: its state, the time of the last read, and what to do.
import { Component, computed, inject } from '@angular/core';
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
};

@Component({
  selector: 'jc-connection',
  imports: [StatePill],
  template: `
    <p>
      <span jcStatePill [tone]="mark()[1]" [glyph]="mark()[0]" [word]="mark()[2]"></span>&ngsp;
      <span>Last read: {{ readAt() }}</span>&ngsp;
      <span>{{ toDo() }}</span>
    </p>
    <!-- Only this is announced: it changes with the connection, not with each message. -->
    <div class="sr-only" role="status">{{ mark()[2] }}. {{ toDo() }}</div>
  `,
  styles: `p { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; color: var(--text-muted); font-size: var(--fs-s); }`,
})
export class ConnectionLine {
  private readonly feed = inject(Feed);
  protected readonly mark = computed(() => LIVE_MARKS[`connection.${this.feed.state()}`]);
  protected readonly readAt = computed(() => {
    const at = this.feed.readAt();
    return at ? time(at, this.feed.now()) : 'unknown';
  });
  protected readonly toDo = computed(() => {
    const state = this.feed.state();
    if (state !== 'other-schema') return TO_DO[state];
    const { found, known } = this.feed.message()!.schema!;
    const numbers = `The registry has schema ${found ?? 'unknown'} and the console reads schemas ${new Intl.ListFormat('en-GB').format(known.map(String))}`;
    if (found === null) return `${numbers}: repair the registry, or start the server on another one.`;
    // A number that it reads: a table or a column of that schema is missing.
    if (known.includes(found)) return `${numbers}, yet a table or a column is missing: update jorch or the console, or repair the registry.`;
    return `${numbers}: update the one that is behind.`;
  });
}
