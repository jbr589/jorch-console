// `/sessions/<address>`: one run, from its go to its closure, as docs/live-views.md says. It is read again at each message of
// the feed, and only what differs is written: what the reader has opened, their focus and their place stay.
import { NgTemplateOutlet } from '@angular/common';
import { Component, Injectable, afterRenderEffect, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { markOf } from '../concepts/marks';
import { ConnectionLine } from '../live/connection-line';
import { useFeed } from '../live/feed';
import { PAYERS, handoverSaying } from '../live/party';
import { QuestionText } from '../live/question';
import { readAnomalies, readEvidence, readFields, readResults, reportKey, sinceStepAbove } from '../live/run';
import { apart, time } from '../live/time';
import type { RunAnswer, RunDetail } from '../live/types';
import { PlanName } from '../plans/plan-name';
import { StatePill } from '../ui/state-pill';

// The states of an integration whose commit is on the trunk, or was: what it says of the yes is then the record of it.
const LANDED = ['integrated', 'pushed', 'reverted'];

// A browser holds six connections to a server, one for each open tab of the console: a read may wait for ever for a free one.
const READ_LIMIT = 10_000;

/**
 * The last answer for `address`: `run` is kept when a later read fails, with `etag`, its value for the server.
 * `movedTo`: the session that has the run now.
 */
interface Answer { address: string; run: RunDetail | null; etag?: string | null; problem: 'missing' | 'failed' | null; movedTo?: string }

/**
 * The last answer that a page of a run has shown, for Back from a page that its header or a gate leads to: the run is there at
 * once, and so is the place of the reader.
 */
@Injectable({ providedIn: 'root' })
class LastRun {
  answer: Answer = { address: '', run: null, problem: null };
}

@Component({
  selector: 'jc-run-page',
  imports: [ConnectionLine, NgTemplateOutlet, PlanName, QuestionText, RouterLink, StatePill],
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
      @if (view.waits.length) {
        <p class="waits">Waits for your answer: @for (one of view.waits; track one.gate) {@if (!$first) {<span class="next">, </span>}<ng-container
          *ngTemplateOutlet="ref; context: { $implicit: one.gate, run: run, touch: true }" />}</p>
      }
      <div class="panel">
        <p class="state">
          <ng-container *ngTemplateOutlet="pill; context: {
            $implicit: run.acceptance?.waiting ? mark('run.waits-for-yes', '') : session(run.shown) }" />
          @if (run.shown !== run.stored) {<span>({{ run.stored }} in the registry)</span>}
        </p>
        @if (run.acceptance?.accepted; as yes) {
          <p>{{ run.acceptance?.untried ? 'You agreed to its merge without trying it' : 'Accepted by you' }}: <ng-container
            *ngTemplateOutlet="ref; context: { $implicit: yes, run: run }" />. No merge of it is recorded yet.</p>
        }
        @if (run.acceptance?.unread) {
          <p>Whether your yes still holds cannot be told: git cannot read the worktree of the run, or its plan on the trunk.</p>
        }
        <dl>
          <div><dt>Plan</dt><dd class="below"><jc-plan-name [name]="run.plan.name" [address]="run.address" /></dd></div>
          @if (run.noGo) {
            <div><dt>Plan state</dt><dd><ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('plan.no-go', 'no go') }" /></dd></div>
          }
          <div><dt>Plan file</dt><dd><code>{{ run.plan.path }}</code></dd></div>
          <div><dt>Revision</dt><dd><code>{{ run.revision }}</code></dd></div>
          @if (run.level) {<div><dt>Level asked for</dt><dd>{{ run.level }}</dd></div>}
          <div><dt>Version</dt><dd><code>{{ run.version }}</code></dd></div>
          <div><dt>Run</dt><dd>{{ run.live ? 'live' : 'over' }}</dd></div>
          <div><dt>Attempt</dt><dd>{{ run.attempt }}</dd></div>
          <div><dt>Permission mode</dt><dd>{{ run.permissionMode ?? 'unknown' }}</dd></div>
          <div><dt>Paid by</dt><dd>{{ payers[run.payer] }}</dd></div>
          @if (run.interactive) {<div><dt>Interactive</dt><dd>yes</dd></div>}
          @if (run.former.length) {<div><dt>Relieved before</dt><dd>{{ run.former.join(', then ') }}</dd></div>}
        </dl>
        @if (run.noGo?.decided === false) {<p>Nothing of this run goes on without a new go of its plan.</p>}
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
          <li class="panel" [attr.id]="one.gate">
            <h3>Gate {{ one.gate }}{{ of(run, one.session) }}</h3>
            <ng-container *ngTemplateOutlet="gate; context: { $implicit: one, after: view.since[one.gate] }" />
          </li>
        } @empty {
          <li class="panel"><h3>Gates</h3><p>No gate was asked.</p></li>
        }
        @for (one of view.integrations; track $index) {
          <li class="panel">
            <h3>Integration <ng-container *ngTemplateOutlet="pill; context: {
              $implicit: one.unaccepted ? mark('run.not-accepted', '') : mark('integration.' + one.state, one.state) }" /></h3>
            <ng-container *ngTemplateOutlet="when; context: { $implicit: 'Asked', at: one.at, after: view.since['integration ' + $index] }" />
            <dl>
              <div><dt>Head</dt><dd><code>{{ one.head }}</code></dd></div>
              <div><dt>Expected</dt><dd><code>{{ one.expected ?? 'none' }}</code></dd></div>
              <div><dt>Merge</dt><dd><code>{{ one.merge ?? 'none' }}</code></dd></div>
            </dl>
            <h4>Evidence</h4>
            @if (one.unaccepted) {<p>Not a failure: when this merge was asked, your word did not let this very commit land.</p>}
            @if (one.accepted; as yes) {
              @if (one.landed || run.acceptance?.accepted === yes) {
                <p>{{ one.agreedUntried ? 'You agreed to its merge without trying it' : 'Accepted by you' }}: <ng-container
                  *ngTemplateOutlet="ref; context: { $implicit: yes, run: run }" /></p>
              } @else {
                <p>Your yes in <ng-container *ngTemplateOutlet="ref; context: { $implicit: yes, run: run }" />, given when this merge
                  was prepared, is not confirmed to hold any more.</p>
              }
            }
            <!-- Until it has landed, nothing is delivered nor merged. -->
            @if (one.delivery; as yes) {
              <p>{{ one.landed ? 'Delivered with its findings by your yes' : 'Your yes to its findings, when this merge was prepared' }}:
                <ng-container *ngTemplateOutlet="ref; context: { $implicit: yes, run: run }" /></p>
            }
            <!-- Not said twice: the yes to merge without trying it, where it is shown, has said it. -->
            @if (one.untried && !(one.agreedUntried && (one.landed || run.acceptance?.accepted === one.accepted))) {
              <p>{{ one.landed ? 'You had not tried the work when it was merged.'
                : 'When this merge was prepared, you had not tried the work.' }}</p>
            }
            @if (one.read; as read) {
              <dl>
                @if ('code' in read) {
                  <div><dt>{{ one.unaccepted ? 'Code' : 'Refused' }}</dt><dd><code>{{ read.code }}</code></dd></div>
                  <div><dt>Reason</dt><dd class="text">{{ read.reason }}</dd></div>
                } @else {
                  <div><dt>Review</dt><dd>{{ read.review.verdict }}</dd></div>
                  <div><dt>Review file</dt><dd><code>{{ read.review.file }}</code></dd></div>
                  @if (read.review.critical !== undefined) {
                    <div><dt>Findings</dt><dd>{{ read.review.critical }} critical, {{ read.review.major }} major, {{ read.review.minor }} minor</dd></div>
                  }
                  @if (read.undone; as undone) {
                    <div><dt>Work of others taken out</dt><dd>@for (file of undone; track $index) {<code>{{ file }}</code>}</dd></div>
                  }
                  @if (read.tests; as tests) {
                    <div><dt>Tests run</dt><dd>{{ tests.ran }}</dd></div>
                    <div><dt>Test files</dt><dd>@for (file of tests.files; track $index) {<code>{{ file }}</code>} @empty {none}</dd></div>
                    @if (tests.criterion) {<div><dt>Criterion</dt><dd>green on the merge too</dd></div>}
                    @if (tests.suite) {<div><dt>Whole suite</dt><dd>green on the merge</dd></div>}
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
              <li><span class="when">{{ at(event.at, true) }}</span> {{ event.actor }} <code>{{ event.act }}</code> {{ event.object }}</li>
            }
          </ul>
        </details>
      } @else {<p>None.</p>}
    } @else {
      <p>Unknown: the run has not been read.</p>
    }

    <ng-template #pill let-mark><span jcStatePill [glyph]="mark[0]" [tone]="mark[1]" [word]="mark[2]"></span></ng-template>
    <!-- A gate by its number: a link when the page has it. -->
    <ng-template #ref let-name let-run="run" let-touch="touch">@if (hasGate(run, name)) {<a [class.touch]="touch" [routerLink]="['/sessions', address()]" [fragment]="name">{{ name }}</a>} @else {<span>{{ name }}</span>}</ng-template>
    <ng-template #when let-label let-time="at" let-after="after">
      @if (time !== null) {<p class="when">{{ label }}: {{ at(time) }}{{ after === undefined ? '' : ', ' + apart(after) }}</p>}
    </ng-template>
    <ng-template #gate let-one let-after="after">
      <ng-container *ngTemplateOutlet="when; context: {
        $implicit: one.state === 'decided' ? 'Decided' : 'Answered', at: one.at, after: after }" />
      <dl>
        <div><dt>Gate</dt><dd>{{ one.gate }}, {{ one.type }}</dd></div>
        <div><dt>State</dt><dd><ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('gate.' + one.state, one.state) }" /></dd></div>
        @if (one.commit) {<div><dt>Commit to try</dt><dd><code>{{ one.commit }}</code></dd></div>}
        <div><dt>Question</dt><dd><jc-question [of]="one" [session]="one.session" /></dd></div>
        @if (one.free) {
          <div><dt>Your words</dt><dd><div class="quote"><p class="by">You wrote:</p><p class="text">{{ one.answer ?? 'none' }}</p></div></dd></div>
        } @else {<div><dt>Answer</dt><dd class="text">{{ one.answer ?? 'none' }}</dd></div>}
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
    dl > div { display: grid; grid-template-columns: 9.5rem minmax(0, 1fr); gap: 0 .75rem; padding-block: .1rem; }
    @media (width < 480px) { dl > div { grid-template-columns: minmax(0, 1fr); padding-block: .2rem; } }
    dt, .when { color: var(--text-muted); font-size: var(--fs-s); }
    dd { margin: 0; }
    dd code + code { display: block; }
    .state { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: 0 0 .5rem; }
    .text { white-space: pre-wrap; }
    /* A line high enough for the place to touch of its links, two characters wide: they take room on each side, over the text. */
    .waits { margin-block: .25rem; line-height: 3rem; }
    .waits .touch { padding-inline: .75rem; margin-inline: -.75rem; }
    .next { margin-inline-end: 1.25rem; }
    pre { padding: .5rem; border-radius: var(--r-sm); background: var(--surface-2); white-space: pre-wrap; }
    ul { margin: .4rem 0 0; padding-inline-start: 1.25rem; }
    details.panel ul { padding: 0; list-style: none; }
  `,
})
export class RunPage {
  protected readonly feed = useFeed();
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  protected readonly address = computed(() => this.params().get('address')!);
  private readonly last = inject(LastRun);
  private readonly answer = signal<Answer>(this.last.answer);
  protected readonly shown = computed((): Answer =>
    this.answer().address === this.address() ? this.answer() : { address: this.address(), run: null, problem: null });
  protected readonly view = computed(() => {
    const { run } = this.shown();
    return run && {
      run,
      waits: run.gates.filter((one) => one.options !== null), // the server gives answers to a gate that waits, and to no other
      since: sinceStepAbove(run),
      results: readResults(run.task.results),
      integrations: run.integrations.map((one) => {
        const read = readEvidence(one.evidence);
        const proof = read && 'review' in read ? read : undefined;
        const gate = run.gates.find((each) => each.gate === proof?.accepted);
        return {
          ...one, read, landed: LANDED.includes(one.state), accepted: proof?.accepted, delivery: proof?.review.gate,
          // Which yes it was, the gate says; when the page has not the gate, `untried` does.
          untried: proof?.untried, agreedUntried: proof?.accepted !== undefined && (gate ?? proof).untried === true,
          unaccepted: one.state === 'refused' && read !== null && 'code' in read && read.code === 'not-accepted',
        };
      }),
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
    // What the page holds for this address now: a 304 says that it is still so, whatever the page holds by then.
    const held = this.shown();
    let run: RunDetail | null = null;
    let etag: string | null | undefined;
    let movedTo: string | undefined;
    let problem: Answer['problem'] = null;
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT);
    try {
      const headers: HeadersInit = held.etag ? { 'if-none-match': held.etag } : {};
      const response = await fetch(`/api/runs/${encodeURIComponent(address)}`, { headers, signal: limit.signal });
      this.unanswered.set(null);
      if (response.status === 304) ({ run, etag } = held);
      else if (response.ok) {
        const answer: RunAnswer = await response.json();
        if ('movedTo' in answer) movedTo = answer.movedTo;
        else {
          run = answer;
          etag = response.headers.get('etag');
        }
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
    this.last.answer = problem === 'failed' ? { ...this.shown(), problem } : { address, run, etag, problem, movedTo };
    this.answer.set(this.last.answer);
  }

  protected hasGate(run: RunDetail, name: string): boolean {
    return run.gates.some((one) => one.gate === name);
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

  protected at(at: number, seconds?: boolean): string {
    return time(at, this.feed.now(), seconds);
  }
}
