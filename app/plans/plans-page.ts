// `/plans`: one row for each plan of docs/live-views.md, as the server sorted them: a card under 720 px. The page sorts nothing;
// it folds the finished plans and filters what it has.
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, afterRenderEffect, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { holds } from '../ideas/ideas';
import { markOf } from '../concepts/marks';
import { causeMark } from '../live/causes';
import { ConnectionLine } from '../live/connection-line';
import { CutText } from '../live/cut-text';
import { useFeed } from '../live/feed';
import { messageKeepingFocus } from '../live/focus';
import { partyName } from '../live/party';
import { time } from '../live/time';
import type { Party, PlanRow } from '../live/types';
import { StatePill } from '../ui/state-pill';
import { rowKey } from './rows';

const FINISHED = ['done', 'abandoned'];

@Component({
  selector: 'jc-plans-page',
  imports: [ConnectionLine, CutText, NgTemplateOutlet, RouterLink, StatePill],
  template: `
    <h1>Plans</h1>
    <jc-connection />
    <p class="note">Only the plans for which a go was asked at least once are listed.</p>
    <p class="filter"><label>Filter <input type="search" [value]="filter()" (input)="filter.set($any($event.target).value)"></label></p>
    @if (filtered()) {<p>Plans shown by the filter: {{ lists() ? lists()!.open.length + lists()!.finished.length : 'unknown' }}</p>}
    <ul>
      @for (plan of lists()?.open; track key(plan)) {
        <ng-container *ngTemplateOutlet="entry; context: { $implicit: plan }" />
      }
      @if (!lists()?.total) {<li>{{ empty() }}</li>}
      @else if (!lists()!.opens) {<li>{{ current() ? 'No plan is open.' : 'Unknown now: no plan was open at the last read.' }}</li>}
      @if (filtered() && lists()?.total && !lists()!.open.length && !lists()!.finished.length) {<li>No plan matches the filter.</li>}
    </ul>
    @if (lists()?.over; as over) {
      <details class="finished" [open]="unfolded()" (toggle)="unfolded.set($any($event.target).open)">
        <summary>Finished: {{ filtered() ? lists()!.finished.length + ' of ' : '' }}{{ over }}</summary>
        <ul>
          @for (plan of lists()!.finished; track key(plan)) {
            <ng-container *ngTemplateOutlet="entry; context: { $implicit: plan }" />
          }
        </ul>
      </details>
    }

    <ng-template #entry let-plan>
    <li class="panel" [attr.data-plan]="key(plan)">
      <div><h2>{{ plan.name }}</h2><p><code>{{ plan.path }}</code></p><p>Repository: <code>{{ plan.repo }}</code></p></div>
      <p>State: <ng-container *ngTemplateOutlet="pill; context: { $implicit: planMark(plan.state) }" />@if (plan.run?.cause; as why) {&ngsp;<ng-container
        *ngTemplateOutlet="pill; context: { $implicit: cause(why) }" />}</p>
      <p>Revision: @if (plan.revision; as revision) {<code>{{ revision.slice(0, 7) }}</code>} @else {none}</p>
      <p>Starts: {{ plan.starts }} of {{ plan.ceiling }}</p>
      <div>
        @if (plan.run; as run) {
          <p>Last run: <a class="touch" [routerLink]="['/sessions', run.address]">{{ run.address }} {{ run.name }}</a></p>
          <p>Run state: <ng-container *ngTemplateOutlet="pill; context: {
            $implicit: run.waitsForYes ? mark('run.waits-for-yes', '') : runMark(run.state) }" /></p>
          <p>Verdict: @if (run.verdict; as verdict) {<ng-container
            *ngTemplateOutlet="pill; context: { $implicit: mark('verdict.' + verdict, verdict) }" />} @else {none}</p>
        } @else {<p>Last run: none</p>}
      </div>
      @if (plan.notes.count) {
        <details [open]="opened().has(key(plan))" (toggle)="toggled(key(plan), $any($event.target).open)">
          <summary>Notes: {{ plan.notes.count > plan.notes.last.length ? 'the last ' + plan.notes.last.length + ' of ' : '' }}{{ plan.notes.count }}</summary>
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
    </ng-template>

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
    .finished { margin-top: var(--gap); }
    .finished > summary { padding-block: .7rem; }
    .filter { margin-block: 0 var(--gap); }
    .filter label { display: block; max-width: 30rem; }
    input { display: block; width: 100%; min-height: 2.75rem; padding-inline: .75rem; border: 1px solid var(--border-strong); border-radius: var(--r-lg); background: var(--surface); box-shadow: var(--shadow-1); color: var(--text); font: inherit; }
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
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly message = messageKeepingFocus(this.feed, (held) => this.placeOf(held));
  protected readonly filter = signal('');
  protected readonly filtered = computed(() => Boolean(this.filter().trim()));
  protected readonly unfolded = signal(false); // the list of the finished plans
  protected readonly opened = signal<ReadonlySet<string>>(new Set()); // the plans whose notes are open
  /** The two lists that the filter leaves; `opens` and `over`: how many plans each has without it. */
  protected readonly lists = computed(() => {
    const overview = this.message()?.overview;
    if (!overview) return null;
    // A plan may be done while its run still waits for its closure.
    const live = new Set(overview.slots.holders.map((one) => one.address));
    const over = (plan: PlanRow) => FINISHED.includes(plan.state) && !(plan.run && live.has(plan.run.address));
    const shown = (plans: PlanRow[]) => plans.filter((plan) => holds(this.filter(), plan.name, plan.path, plan.repo));
    const [finished, open] = [overview.plans.filter(over), overview.plans.filter((plan) => !over(plan))];
    return { open: shown(open), finished: shown(finished), opens: open.length, over: finished.length, total: overview.plans.length };
  });
  protected readonly current = computed(() => this.feed.state() === 'live');
  protected readonly key = rowKey;
  protected readonly mark = markOf;
  protected readonly cause = causeMark;

  // The row that a link of another page leads to comes with the anchor of the address. Once it is reached, the anchor
  // leaves the address: else Back to this page would lead to the row again, and not to the place where the reader was.
  constructor() {
    const document = inject(DOCUMENT);
    let wanted = inject(ActivatedRoute).snapshot.fragment;
    // After the line of the connection has said its height, which the row is to stop under.
    afterRenderEffect({ read: () => {
      this.unfolded(); // the row may be there only once its list is open
      if (!wanted || !this.lists()) return;
      const row = [...this.host.querySelectorAll<HTMLElement>('[data-plan]')].find((one) => one.dataset['plan'] === wanted);
      if (row?.closest('details:not([open])')) return this.unfolded.set(true);
      wanted = null;
      row?.scrollIntoView();
      history.replaceState(history.state, '', document.location.pathname);
    } });
  }

  protected toggled(key: string, open: boolean): void {
    this.opened.update((opened) => new Set(open ? [...opened, key] : [...opened].filter((one) => one !== key)));
  }

  /** The same link or summary of the same plan; when its list is folded, the summary of that list. */
  private placeOf(held: HTMLElement) {
    const key = held.closest<HTMLElement>('[data-plan]')?.dataset['plan'];
    const tag = held.tagName;
    return () => {
      if (key === undefined) return held;
      const row = [...this.host.querySelectorAll<HTMLElement>('[data-plan]')].find((one) => one.dataset['plan'] === key);
      return row?.closest('details.finished:not([open])')?.querySelector('summary') ?? row?.querySelector<HTMLElement>(tag.toLowerCase());
    };
  }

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
