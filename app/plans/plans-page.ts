// `/plans`: one row for each plan of docs/live-views.md, as the server sorted them: a card under 720 px. The page sorts nothing.
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { markOf } from '../concepts/marks';
import { ConnectionLine } from '../live/connection-line';
import { CutText } from '../live/cut-text';
import { useFeed } from '../live/feed';
import { messageKeepingFocus } from '../live/focus';
import { partyName } from '../live/party';
import { time } from '../live/time';
import type { Party } from '../live/types';
import { StatePill } from '../ui/state-pill';

@Component({
  selector: 'jc-plans-page',
  imports: [ConnectionLine, CutText, NgTemplateOutlet, RouterLink, StatePill],
  template: `
    <h1>Plans</h1>
    <jc-connection />
    <p class="note">Only the plans for which a go was asked at least once are listed.</p>
    <ul>
      @for (plan of plans(); track plan.repo + '\n' + plan.name) {
        <li class="panel">
          <div><h2>{{ plan.name }}</h2><p><code>{{ plan.path }}</code></p><p>Repository: <code>{{ plan.repo }}</code></p></div>
          <p>State: <ng-container *ngTemplateOutlet="pill; context: { $implicit: planMark(plan.state) }" /></p>
          <p>Revision: @if (plan.revision; as revision) {<code>{{ revision }}</code>} @else {none}</p>
          <p>Starts: {{ plan.starts }} of {{ plan.ceiling }}</p>
          <div>
            @if (plan.run; as run) {
              <p>Last run: <a [routerLink]="['/sessions', run.address]">{{ run.address }} {{ run.name }}</a></p>
              <p>Run state: <ng-container *ngTemplateOutlet="pill; context: { $implicit: runMark(run.state) }" /></p>
              <p>Verdict: @if (run.verdict; as verdict) {<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: mark('verdict.' + verdict, verdict) }" />} @else {none}</p>
            } @else {<p>Last run: none</p>}
          </div>
          @if (plan.notes.count) {
            <details>
              <summary>Notes: {{ plan.notes.count }}</summary>
              <ul>
                @for (note of plan.notes.last; track note.id) {
                  <li>
                    <p><span>{{ note.from ? party(note.from) : 'you' }}</span>, <span>{{ when(note.at) }}</span></p>
                    <jc-cut-text [cut]="note.text" />
                  </li>
                }
              </ul>
            </details>
          }
        </li>
      } @empty {
        <li>{{ empty() }}</li>
      }
    </ul>

    <ng-template #pill let-mark><span jcStatePill [glyph]="mark[0]" [tone]="mark[1]" [word]="mark[2]"></span></ng-template>
  `,
  styles: `
    ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); margin: 0; padding: 0; list-style: none; }
    li { overflow-wrap: anywhere; }
    li.panel { padding: var(--pad); }
    h2 { margin: 0; font-size: var(--fs); }
    p { margin: .35rem 0 0; }
    .note { margin-block: 0 .5rem; color: var(--text-muted); font-size: var(--fs-s); }
    details { min-width: 0; grid-column: 1 / -1; }
    summary { cursor: pointer; }
    details ul { margin-top: .5rem; }
    [data-state-pill] { max-width: 100%; white-space: normal; } /* an unknown word may be long */
    @media (width >= 720px) {
      li.panel { display: grid; gap: var(--gap); }
      /* The second column holds the longest known state on one line. */
      li.panel { grid-template-columns: minmax(0, 2fr) minmax(7.5rem, 1fr) repeat(2, minmax(0, 1fr)) minmax(0, 2fr); }
      li.panel > p, div > :first-child { margin-top: 0; }
    }
  `,
})
export class PlansPage {
  private readonly feed = useFeed();
  private readonly message = messageKeepingFocus(this.feed);
  protected readonly plans = computed(() => this.message()?.overview?.plans);
  protected readonly mark = markOf;

  protected readonly party = (one: Party) => partyName(one);

  protected when(at: number | null): string {
    return at === null ? 'time unknown' : time(at, this.feed.now());
  }

  protected planMark(state: string) {
    return markOf(`plan.${state.replaceAll(' ', '-')}`, state);
  }

  /** A start that failed is observed and on no concept page: its sign is that of the cause on /sessions. */
  protected runMark(state: string) {
    return markOf(state === 'failed-start' ? 'cause.failed-start' : `session.${state}`, state);
  }

  /** A list that was never read, or was empty at a read that is not the present one, is not known to be empty. */
  protected empty(): string {
    if (!this.feed.message()?.overview) return `Unknown: the registry ${this.feed.readAt() ? 'cannot be read now' : 'has not been read'}.`;
    return this.feed.state() === 'live' ? 'No plan has had its go asked.' : 'Unknown now: nothing was here at the last read.';
  }
}
