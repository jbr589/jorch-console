// `/sessions/<address>`: one run, from its go to its closure, as docs/live-views.md says. It is read again at each message of
// the feed, and only what differs is written: what the reader has opened, their focus and their place stay.
import { NgTemplateOutlet } from '@angular/common';
import { Component, afterRenderEffect, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { markOf } from '../concepts/marks';
import { ConnectionLine } from '../live/connection-line';
import { useFeed } from '../live/feed';
import { PAYERS, handoverSaying } from '../live/party';
import { readAnomalies, readEvidence, readFields, readResults, reportKey, sinceStepAbove } from '../live/run';
import { apart, time } from '../live/time';
import type { RunAnswer, RunDetail } from '../live/types';
import { StatePill } from '../ui/state-pill';

// A browser holds six connections to a server, one for each open tab of the console: a read may wait for ever for a free one.
const READ_LIMIT = 10_000;

/** The last answer for `address`: `run` is kept when a later read fails. `movedTo`: the session that has the run now. */
interface Answer { address: string; run: RunDetail | null; problem: 'missing' | 'failed' | null; movedTo?: string }

@Component({
  selector: 'jc-run-page',
  imports: [ConnectionLine, NgTemplateOutlet, RouterLink, StatePill],
  template: `
    <h1>{{ address() }} {{ view()?.run?.name }}</h1>
    <jc-connection />
    @if (unanswered() === address() && feed.state() !== 'disconnected') {
      <p>The server does not answer the read of this run: close some other tabs of the console.
        @if (view()) {What follows is from an earlier read.}</p>
    }
    @if (shown().movedTo; as heir) {
      <p>{{ address() }} was relieved. Its run is now that of <a [routerLink]="['/sessions', heir]">{{ heir }}</a>, with all that came before.</p>
    } @else if (shown().problem === 'missing') {
      <p>No run has this address.</p>
      <p><a routerLink="/sessions">Go to Sessions</a></p>
    } @else if (view(); as view) {
      @let run = view.run;
      @if (shown().problem) {<p>The run cannot be read now: what follows is from an earlier read.</p>}
      <div class="panel">
        <p class="state">
          <ng-container *ngTemplateOutlet="pill; context: { $implicit: session(run.observed ?? run.stored) }" />
          @if (run.observed) {<span>(stored: {{ run.stored }})</span>}
        </p>
        <dl>
          <div><dt>Plan</dt><dd>{{ run.plan.name }}</dd></div>
          <div><dt>Plan file</dt><dd><code>{{ run.plan.path }}</code></dd></div>
          <div><dt>Revision</dt><dd><code>{{ run.revision }}</code></dd></div>
          <div><dt>Version</dt><dd><code>{{ run.version }}</code></dd></div>
          <div><dt>Run</dt><dd>{{ run.live ? 'live' : 'over' }}</dd></div>
          <div><dt>Attempt</dt><dd>{{ run.attempt }}</dd></div>
          <div><dt>Permission mode</dt><dd>{{ run.permissionMode ?? 'unknown' }}</dd></div>
          <div><dt>Paid by</dt><dd>{{ payers[run.payer] }}</dd></div>
          @if (run.interactive) {<div><dt>Interactive</dt><dd>yes</dd></div>}
          @if (run.former.length) {<div><dt>Relieved before</dt><dd>{{ run.former.join(', then ') }}</dd></div>}
        </dl>
        @if (run.handover; as handover) {<p>{{ handoverSaying(run.address, handover) }}</p>}
        @if (run.former.length) {
          <p>This run has gone from one session to the next. The worktree and the branch keep the name of the first one, {{ run.former[0] }}.</p>
        }
      </div>

      <h2>Steps</h2>
      <ol>
        <li class="panel">
          <h3>Go</h3>
          @if (run.go; as go) {
            <ng-container *ngTemplateOutlet="gate; context: { $implicit: go, after: view.since['go'] }" />
          } @else {<p>{{ run.launchedAt === null ? 'Not reached.' : 'No go of this revision was found.' }}</p>}
        </li>
        <li class="panel">
          <h3>Launch</h3>
          <ng-container *ngTemplateOutlet="when; context: { $implicit: 'Launched', at: run.launchedAt, after: view.since['launch'] }" />
          @if (run.worktree; as worktree) {
            <dl>
              <div><dt>Worktree</dt><dd><code>{{ worktree.path }}</code></dd></div>
              <div><dt>Branch</dt><dd><code>{{ worktree.branch }}</code></dd></div>
              <div><dt>Base</dt><dd><code>{{ worktree.base }}</code></dd></div>
              <div><dt>Worktree state</dt><dd>{{ worktree.state }}</dd></div>
            </dl>
          } @else {<p>{{ run.launchedAt === null ? 'Not reached.' : 'No worktree.' }}</p>}
        </li>
        <li class="panel">
          <h3>Task <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('task.' + run.task.state, run.task.state) }" /></h3>
          @if (run.task.state === 'todo' && run.task.at === null) {<p>Not reached.</p>}
          <ng-container *ngTemplateOutlet="when; context: {
            $implicit: run.task.state === 'done' || run.task.failures > 1 ? 'Ended' : 'Started', at: run.task.at, after: view.since['task'] }" />
          <dl>
            <div><dt>Failures</dt><dd>{{ run.task.failures }}</dd></div>
            <div><dt>Start commit</dt><dd><code>{{ run.task.start ?? 'none' }}</code></dd></div>
            <div><dt>Checked commit</dt><dd><code>{{ run.task.checked ?? 'none' }}</code></dd></div>
          </dl>
          <h4>Checks</h4>
          @if (view.results; as results) {
            @for (result of results; track result.commit) {
              <p><code>{{ result.commit }}</code>: {{ result.green ? 'green' : 'red' }}</p>
              @if (result.why !== null) {<details><summary>Why it is red</summary><pre>{{ result.why }}</pre></details>}
            } @empty {<p>None.</p>}
          } @else {<pre>{{ run.task.results }}</pre>}
        </li>
        @for (one of run.gates; track one.gate) {
          <li class="panel">
            <h3>Gate {{ one.gate }}{{ of(run, one.session) }}</h3>
            <ng-container *ngTemplateOutlet="gate; context: { $implicit: one, after: view.since[one.gate] }" />
          </li>
        } @empty {
          <li class="panel"><h3>Gates</h3><p>No gate was asked.</p></li>
        }
        @for (one of view.integrations; track $index) {
          <li class="panel">
            <h3>Integration <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('integration.' + one.state, one.state) }" /></h3>
            <ng-container *ngTemplateOutlet="when; context: { $implicit: 'Asked', at: one.at, after: view.since['integration ' + $index] }" />
            <dl>
              <div><dt>Head</dt><dd><code>{{ one.head }}</code></dd></div>
              <div><dt>Expected</dt><dd><code>{{ one.expected ?? 'none' }}</code></dd></div>
              <div><dt>Merge</dt><dd><code>{{ one.merge ?? 'none' }}</code></dd></div>
            </dl>
            <h4>Evidence</h4>
            @if (one.read; as read) {
              <dl>
                @if ('code' in read) {
                  <div><dt>Refused</dt><dd><code>{{ read.code }}</code></dd></div>
                  <div><dt>Reason</dt><dd class="text">{{ read.reason }}</dd></div>
                } @else {
                  <div><dt>Review</dt><dd>{{ read.review.verdict }}</dd></div>
                  <div><dt>Review file</dt><dd><code>{{ read.review.file }}</code></dd></div>
                  @if (read.tests; as tests) {
                    <div><dt>Tests run</dt><dd>{{ tests.ran }}</dd></div>
                    <div><dt>Test files</dt><dd>@for (file of tests.files; track $index) {<code>{{ file }}</code>} @empty {none}</dd></div>
                  } @else {<div><dt>Tests</dt><dd>none</dd></div>}
                }
              </dl>
            } @else if (one.evidence === null) {<p>None.</p>} @else {<pre>{{ one.evidence }}</pre>}
          </li>
        } @empty {
          <li class="panel"><h3>Integration</h3><p>Not reached.</p></li>
        }
        @for (report of view.reports; track report.key) {
          <li class="panel" [attr.id]="report.last ? 'report' : null">
            <h3>Report, version {{ report.version }}{{ of(run, report.session) }}&ngsp;
              <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('verdict.' + report.verdict, report.verdict) }" /></h3>
            <ng-container *ngTemplateOutlet="when; context: { $implicit: 'Filed', at: report.at, after: view.since[report.key] }" />
            <dl>
              <div><dt>Precheck</dt><dd>{{ report.precheck }}</dd></div>
              <div><dt>Acknowledged</dt><dd>{{ report.acknowledged ? 'yes' : 'no' }}</dd></div>
              <div><dt>Stale</dt><dd>{{ report.stale ? 'yes, it no longer counts' : 'no' }}</dd></div>
            </dl>
            @if (report.unfolded) {
              <ng-container *ngTemplateOutlet="points; context: { $implicit: report }" />
            } @else {
              <details><summary>Open points and anomalies</summary><ng-container *ngTemplateOutlet="points; context: { $implicit: report }" /></details>
            }
            @if (report.read; as fields) {
              <details><summary>Other fields</summary>
                <dl>@for (field of fields; track field[0]) {
                  @if (field[0] !== 'Open points') {<div><dt>{{ field[0] }}</dt><dd class="text">{{ field[1] }}</dd></div>}
                }</dl>
              </details>
            }
            <details><summary>Detail</summary><pre>{{ report.detail }}</pre></details>
          </li>
        } @empty {
          <li class="panel" id="report"><h3>Report</h3><p>Not reached.</p></li>
        }
        <li class="panel">
          <h3>Closure</h3>
          <ng-container *ngTemplateOutlet="when; context: { $implicit: 'Closed', at: run.closedAt, after: view.since['closure'] }" />
          @if (run.closedAt === null) {<p>{{ run.stored === 'closed' ? 'Closed, at a time that was not kept.' : 'Not reached.' }}</p>}
        </li>
      </ol>

      <h2>Events</h2>
      @if (run.events.length) {
        <details class="panel">
          <summary>The last {{ run.events.length }}, the latest first</summary>
          <ul>
            @for (event of run.events; track event.at + ' ' + event.actor + ' ' + event.act + ' ' + event.object) {
              <li><span class="when">{{ at(event.at) }}</span> {{ event.actor }} <code>{{ event.act }}</code> {{ event.object }}</li>
            }
          </ul>
        </details>
      } @else {<p>None.</p>}
    } @else {
      <p>Unknown: the run has not been read.</p>
    }

    <ng-template #pill let-mark><span jcStatePill [glyph]="mark[0]" [tone]="mark[1]" [word]="mark[2]"></span></ng-template>
    <ng-template #when let-label let-time="at" let-after="after">
      @if (time !== null) {<p class="when">{{ label }}: {{ at(time) }}{{ after === undefined ? '' : ', ' + apart(after) }}</p>}
    </ng-template>
    <ng-template #gate let-one let-after="after">
      <ng-container *ngTemplateOutlet="when; context: {
        $implicit: one.state === 'decided' ? 'Decided' : 'Answered', at: one.at, after: after }" />
      <dl>
        <div><dt>Gate</dt><dd>{{ one.gate }}, {{ one.type }}</dd></div>
        <div><dt>State</dt><dd><ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('gate.' + one.state, one.state) }" /></dd></div>
        <div><dt>Question</dt><dd class="text">{{ one.question || 'none' }}</dd></div>
        <div><dt>Answer</dt><dd class="text">{{ one.answer ?? 'none' }}</dd></div>
        <div><dt>Note</dt><dd class="text">{{ one.note ?? 'none' }}</dd></div>
      </dl>
    </ng-template>
    <ng-template #points let-report>
      <h4>Open points</h4>
      @if (report.read; as fields) {<p class="text">{{ openPoints(fields) }}</p>} @else {<pre>{{ report.fields }}</pre>}
      <h4>Anomalies</h4>
      @if (report.list; as list) {
        @if (list.length) {<ul>@for (one of list; track $index) {<li class="text">{{ one }}</li>}</ul>} @else {<p>None.</p>}
      } @else {<pre>{{ report.anomalies }}</pre>}
    </ng-template>
  `,
  styles: `
    :host { display: block; max-width: 56rem; overflow-wrap: anywhere; }
    h2 { margin: 2rem 0 .5rem; font-size: var(--fs-section); }
    h3 { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: 0; font-size: 1rem; }
    h4 { margin: .9rem 0 0; font-size: var(--fs-s); }
    ol { display: grid; gap: var(--gap); margin: 0; padding: 0; list-style: none; }
    .panel { padding: var(--pad); }
    p, pre, dl, details { margin: .4rem 0 0; }
    details.panel { margin: 0; }
    summary { min-height: 1.5rem; cursor: pointer; }
    dl div { display: grid; grid-template-columns: 9.5rem minmax(0, 1fr); gap: 0 .75rem; padding-block: .1rem; }
    @media (width < 480px) { dl div { grid-template-columns: minmax(0, 1fr); padding-block: .2rem; } }
    dt, .when { color: var(--text-muted); font-size: var(--fs-s); }
    dd { margin: 0; }
    dd code + code { display: block; }
    .state { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: 0 0 .5rem; }
    .text { white-space: pre-wrap; }
    pre { padding: .5rem; border-radius: var(--r-sm); background: var(--surface-2); white-space: pre-wrap; }
    ul { margin: .4rem 0 0; padding-inline-start: 1.25rem; }
    details.panel ul { padding: 0; list-style: none; }
  `,
})
export class RunPage {
  protected readonly feed = useFeed();
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly address = computed(() => this.params().get('address')!);
  private readonly answer = signal<Answer>({ address: '', run: null, problem: null });
  protected readonly shown = computed((): Answer =>
    this.answer().address === this.address() ? this.answer() : { address: this.address(), run: null, problem: null });
  protected readonly view = computed(() => {
    const { run } = this.shown();
    return run && {
      run,
      since: sinceStepAbove(run),
      results: readResults(run.task.results),
      integrations: run.integrations.map((one) => ({ ...one, read: readEvidence(one.evidence) })),
      reports: run.reports.map((one, index) => {
        const last = index === run.reports.length - 1;
        const key = reportKey(one);
        if (last) this.unfolded.add(key);
        return {
          ...one, key, last, unfolded: this.unfolded.has(key),
          read: readFields(one.fields), list: readAnomalies(one.anomalies),
        };
      }),
    };
  });
  /** The reports that were the last one while the page was open stay unfolded: a new one takes nothing from what is read. */
  private readonly unfolded = new Set<string>();
  protected readonly mark = markOf;
  protected readonly payers = PAYERS;
  protected readonly handoverSaying = handoverSaying;
  protected readonly apart = apart;
  // An answer older than the one shown is dropped: they do not all come in the order they were asked.
  private asked = 0;
  private answered = 0;
  /** The address whose read was given up, until the server answers again. */
  protected readonly unanswered = signal<string | null>(null);

  constructor() {
    effect(() => {
      const address = this.address();
      this.feed.message();
      untracked(() => this.read(address));
    });
    // The anchor of the address comes with the run, after the router has looked for it. Once: a later read moves nothing.
    let opened = '';
    afterRenderEffect(() => {
      if (!this.view() || opened === this.address()) return;
      opened = this.address();
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    });
  }

  private async read(address: string): Promise<void> {
    const turn = ++this.asked;
    let run: RunDetail | null = null;
    let movedTo: string | undefined;
    let problem: Answer['problem'] = null;
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT);
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(address)}`, { signal: limit.signal });
      this.unanswered.set(null);
      if (response.ok) {
        const answer: RunAnswer = await response.json();
        if ('movedTo' in answer) movedTo = answer.movedTo;
        else run = answer;
      } else if (response.status === 404) problem = 'missing';
      // A busy registry tells nothing: what was known stays.
      else if ((await response.json()).status === 'busy') return;
      else problem = 'failed';
    } catch {
      // A read that was not given up has found no server: the line of the connection says it.
      if (limit.signal.aborted && turn > this.answered) this.unanswered.set(address);
      return;
    } finally {
      clearTimeout(timer);
    }
    if (turn < this.answered) return;
    this.answered = turn;
    this.answer.set(problem === 'failed' ? { ...this.shown(), problem } : { address, run, problem, movedTo });
  }

  /** Whose a gate or a report is, once the run has had several sessions. */
  protected of(run: RunDetail, session: string): string {
    return run.former.length ? ` of ${session}` : '';
  }

  protected openPoints(fields: [string, string][]): string {
    return fields.find(([label]) => label === 'Open points')?.[1] ?? 'unknown';
  }

  /** An observed state that no concept page has is a cause of /sessions; a known word starts with a capital here. */
  protected session(state: string) {
    const [glyph, tone, word] = markOf(state === 'failed-start' ? 'cause.failed-start' : `session.${state}`, state);
    return [glyph, tone, tone === 'unknown' ? word : word[0].toUpperCase() + word.slice(1)];
  }

  protected at(at: number): string {
    return time(at, this.feed.now());
  }
}
