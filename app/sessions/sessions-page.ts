// `/sessions`: the groups of docs/live-views.md, as the server sorted them. The page sorts and decides nothing.
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, afterNextRender, afterRenderEffect, computed, effect, inject, linkedSignal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { markOf } from '../concepts/marks';
import { causeMark } from '../live/causes';
import { ConnectionLine } from '../live/connection-line';
import { CutText } from '../live/cut-text';
import { useFeed } from '../live/feed';
import { Folded } from '../live/folded';
import { messageKeepingFocus } from '../live/focus';
import { PAYERS, handoverSaying, partyName } from '../live/party';
import { QuestionText } from '../live/question';
import { duration, time } from '../live/time';
import { waiting } from '../live/waiting';
import { PlanName } from '../plans/plan-name';
import type { Closed, Instruction, Message, OpenRequest, Party, Queued, Slots, Stuck, Wait } from '../live/types';
import { Command } from '../ui/command';
import { StatePill } from '../ui/state-pill';
import { actWords } from './acts';
import { quotaLines } from './quota';

const TITLE = 'Sessions · jorch console'; // that of the route
const NEXT: Record<Stuck['next'], string> = {
  orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', go: 'you: its plan needs a new go', session: 'the session',
};
const WAITS: Record<NonNullable<Queued['wait']> | 'nothing', string> = {
  repository: 'its repository', changed: 'a new go, since its file has changed', unreadable: 'git, to read its file',
  refused: 'jorch, which refuses to start it', prerequisite: 'another plan',
  instruction: 'the end of instruction', setting: 'the setting of the slots', 'no-slot': 'a free slot',
  'over-quota': 'your go-ahead, since the ceiling of the day is passed', nothing: 'nothing, it can start',
};
const BLOCKS: Record<string, string> = {
  launch: 'every start and resume of a session', integration: 'every landing on the trunk', push: 'every push, which jorch does not enforce',
  all: 'every act that starts, changes or lands work; jorch does not enforce it for a push', none: 'nothing: it is only to be read and acknowledged',
};
const ANSWERS: Record<OpenRequest['next'], string> = {
  addressee: 'the session asked', orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator',
};
const MOVERS: Record<Queued['next'], string> = {
  nobody: 'nobody', orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', human: 'you', tomorrow: 'nobody',
};
const WRONG: Record<Extract<Wait, { kind: 'plan' }>['cause'], string> = {
  changed: 'its file has changed', prerequisite: 'a prerequisite is abandoned', unreadable: 'it cannot be read',
  refused: 'jorch refuses to start it',
};
const HOW: Record<NonNullable<Closed['how']>, string> = { 'never-started': 'never started', abandoned: 'abandoned' };
// An entry of a kind that is newer than this page.
const UNKNOWN = 'An entry that this page does not know';
// The session that the title of an entry names, where the focus follows it: a request names none, and "Restart" the last one.
const titled = (wait: Wait) => wait.kind === 'gate' || wait.kind === 'handover' || wait.kind === 'unacknowledged' ? wait.address
  : wait.kind === 'orchestrator' ? wait.former : null;
// Two repositories may have a plan of one name; a new go moves a plan, whose entry leaves and comes back.
const planKey = (plan: { repo: string; name: string; since: number | null }) => `${plan.repo}\n${plan.name}\n${plan.since}`;
const keyOf = (wait: Wait) => wait.kind === 'gate' ? wait.gate : wait.kind === 'plan' ? planKey(wait)
  : wait.kind === 'setting' ? wait.kind : wait.kind === 'request' ? wait.request : wait.kind === 'unacknowledged' ? `late ${wait.notice}`
  : wait.kind === 'handover' ? `handover ${wait.address}` : wait.kind === 'orchestrator' ? `orchestrator ${wait.former}`
  : wait.kind === 'no-go' ? `no-go ${wait.address}` : wait.kind === 'ceiling' ? wait.kind : wait.kind === 'repository' ? `repository ${wait.name}`
  : JSON.stringify(wait); // of a kind that the page does not know: all that it holds tells it from another one
// A question in a quote has no rule to see when it is announced: it says who asks it.
const saying = (wait: Wait) => wait.kind === 'gate'
  ? `${wait.gate}, ${wait.type}${wait.byJorch || !wait.question ? '' : `, as ${wait.address} asks it`}: ${wait.question}`
  : wait.kind === 'repository' ? `jorch cannot work in the repository ${wait.name}`
  : wait.kind === 'plan' ? `Plan ${wait.name} of ${wait.repo}: ${WRONG[wait.cause]}`
  : wait.kind === 'setting' ? 'The setting of the slots cannot be read'
  : wait.kind === 'ceiling' ? 'The ceiling of the day is passed'
  : wait.kind === 'request' ? `${wait.request}, overdue: the orchestrator has not answered`
  : wait.kind === 'unacknowledged' ? `${wait.address} ${wait.name} has not acknowledged ${wait.instructions.join(', ')}`
  : wait.kind === 'no-go' ? `${wait.address} ${wait.name}: the plan ${wait.plan} needs a new go`
  : wait.kind === 'handover' ? `${wait.address} ${wait.name}: its handover was given up ${wait.times} times in a row`
  : wait.kind === 'orchestrator' ? `${wait.former ? 'Restart' : 'Start'} the orchestrator` : UNKNOWN;
const addressOf = (one: { address: string }) => one.address;

// Of an instruction that stays, the lines of its sessions leave before the new ones come, as the entries do. When none stays, the
// new ones come at once: an empty list for one rendering would take away the block that the reader may have opened.
const staying = (now: Instruction, was: Instruction): Instruction => {
  const kept = now.sessions.filter((one) => was.sessions.some((before) => before.address === one.address));
  return { ...now, sessions: kept.length ? kept : now.sessions };
};

/**
 * A list shown in two renderings of one tick: those that leave go first, then the new ones come. In one rendering, Angular
 * may move an entry that stays, which takes its focus and its selected text away. When none stays, one rendering is enough.
 * `within` does the same for a list inside an entry.
 */
function inTwoSteps<T>(list: () => T[] | undefined, key: (one: T) => string, within: (now: T, was: T) => T = (now) => now) {
  const shown = linkedSignal<T[] | undefined, T[] | undefined>({
    source: list,
    computation: (next, previous) => {
      const was = new Map(previous?.value?.map((one) => [key(one), one]));
      const kept = next?.filter((one) => was.has(key(one))).map((one) => within(one, was.get(key(one))!));
      return kept?.length ? kept : next;
    },
  });
  afterRenderEffect(() => shown.set(list()));
  return shown;
}

@Component({
  selector: 'jc-sessions-page',
  imports: [Command, ConnectionLine, CutText, Folded, NgTemplateOutlet, PlanName, QuestionText, RouterLink, StatePill],
  template: `
    <h1>Sessions</h1>
    <jc-connection>
      <nav aria-label="Groups">
        @for (one of banner(); track one.id) {
          <button type="button" (click)="goTo(one.id)" [attr.data-tone]="one.tone">
            <span class="number"><span aria-hidden="true">{{ one.glyph }}</span>&ngsp;@if (one.count === 'unknown') {<span aria-hidden="true">?</span><span class="sr-only">unknown</span>} @else {{{ one.count }}}</span>&ngsp;
            <span>{{ one.word }}</span></button>
        }
      </nav>
    </jc-connection>
    <!-- Only what is new is added, and so announced. The status of the page stays that of the connection. -->
    <div class="sr-only" role="log" aria-label="New in Waiting for you">
      @for (one of said(); track one.key) {<p>Waiting for you: {{ one.text }}</p>}
    </div>

    <section aria-labelledby="waiting">
      <div class="head"><h2 id="waiting">Waiting for you: {{ count(overview()?.waiting) }}</h2>
        @if (details().waiting; as detail) {<p>{{ detail }}</p>}</div>
      <p class="note">Permission prompts, other question dialogs and some notices of jorch, such as a failed turn of a run, are not seen here.
        <code>jorch status</code> lists them.</p>
      <ul>
        @for (wait of waiting(); track key(wait)) {
          <li class="panel edge" [attr.data-entry]="key(wait)" [attr.data-session]="titled(wait)">
            @if (wait.kind === 'gate') {
              <h3 class="ask"><ng-container *ngTemplateOutlet="who; context: { $implicit: wait, linked: runs().has(wait.address) }" /> asks you&ngsp;
                <a class="type touch" routerLink="/concepts/gate"><ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('gate.asked', wait.type) }" /></a></h3>
              <jc-question [of]="wait" [session]="wait.address" [folds]="true" />
              @if (wait.commit) {<p>Commit to try: <code>{{ wait.commit }}</code></p>}
              <p>{{ wait.gate }}. Plan: {{ wait.plan ?? 'none' }}. Asked: {{ since(wait.since) }}.</p>
              @if (wait.repo) {<p>Repository: <code>{{ wait.repo }}</code></p>}
            } @else if (wait.kind === 'repository') {
              <h3>jorch cannot work in the repository {{ wait.name }}</h3>
              <p class="text">What is wrong: {{ wait.problem }}.</p>
              <p class="text">You: {{ wait.act }}.</p>
              @if (wait.command) {<jc-command [command]="wait.command" />}
            } @else if (wait.kind === 'orchestrator') {
              <h3>{{ wait.former ? 'Restart' : 'Start' }} the orchestrator</h3>
              <p>{{ wait.former ? 'No orchestrator is running. The last one was ' + wait.former + '.' : 'No session has been the orchestrator yet.' }}</p>
              @if (wait.resume) {
                <p>You: run this command. {{ wait.former }} goes on, with its conversation and its payer.</p>
                <jc-command [command]="wait.resume" />
                <p>Only if that fails, this one starts another orchestrator, without the conversation of {{ wait.former }}.</p>
              } @else {<p>You: run this command.</p>}
              @if (wait.keyed; as address) {<ng-container *ngTemplateOutlet="keyed; context: { $implicit: address }" />}
              <jc-command [command]="wait.command" />
            } @else if (wait.kind === 'handover') {
              <h3><ng-container *ngTemplateOutlet="who; context: { $implicit: wait, linked: runs().has(wait.address) }" />&ngsp;
                <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('wait.handover', '') }" /></h3>
              <p>Its handover was given up {{ wait.times }} times in a row. It still has its job. <span>Since: {{ since(wait.since) }}.</span></p>
              @if (wait.reason !== null) {<p class="text">What jorch says of the last one: {{ wait.reason }}</p>}
              <p>You: look at its window, with this command.</p>
              <jc-command [command]="'jorch show ' + wait.address" />
              <p>{{ wait.notices.length > 1 ? 'These commands, in a terminal, take' : 'This command, in a terminal, takes' }} the entry away:</p>
              @for (notice of wait.notices; track notice) {<jc-command [command]="'jorch ack ' + notice" />}
            } @else if (wait.kind === 'setting') {
              <h3>The setting of the slots cannot be read</h3>
              <p>File: <code>{{ wait.file }}</code></p>
              <p>What is wrong: {{ wait.problem }}.</p>
              <p>You: correct it. The orchestrator launches nothing until then.</p>
            } @else if (wait.kind === 'ceiling') {
              <h3>The ceiling of the day is passed</h3>
              <p>Waiting for it: {{ wait.plans.join(', ') }}. What runs goes on.</p>
              @if (wait.tell; as tell) {
                <p>You: write to the orchestrator, {{ tell.address }} {{ tell.name }}, in its window: it then asks you whether to launch.</p>
                <jc-command [command]="'jorch show ' + tell.address" />
              } @else {<p>You: once the orchestrator is back, write to it in its window: it then asks you whether to launch.</p>}
            } @else if (wait.kind === 'request') {
              <h3>{{ wait.request }} · {{ wait.type }} <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('request.overdue', '') }" /></h3>
              <jc-cut-text [cut]="wait.text" [by]="'As ' + party(wait.from) + ' asks it:'" [folds]="true" />
              <p>Asked by: <span>{{ party(wait.from) }}</span>@if (wait.from.closed) {<span>, closed</span>}. <span>Since: {{ since(wait.since) }}.</span></p>
              <p>You: tell the orchestrator, <ng-container *ngTemplateOutlet="who; context: { $implicit: wait, linked: runs().has(wait.address) }" />, in its window,
                to answer {{ wait.request }}.</p>
              <p>Once this is done, this command, in a terminal, takes the entry away:</p>
              <jc-command [command]="'jorch ack ' + wait.notice" />
            } @else if (wait.kind === 'unacknowledged') {
              <h3><ng-container *ngTemplateOutlet="who; context: { $implicit: wait, linked: runs().has(wait.address) }" />&ngsp;
                <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('wait.unacknowledged', '') }" /></h3>
              <p>Late to acknowledge: {{ wait.instructions.join(', ') }}. <span>Since: {{ since(wait.since) }}.</span></p>
              <p>You: look at the window of this session.</p>
              @if (wait.orchestrator) {
                <p>It is the orchestrator: the notice may be about something else as well, such as a report that it has not read.
                  Read <code>jorch status</code> first.</p>
              }
              <p>This command, in a terminal, takes the entry away:</p>
              <jc-command [command]="'jorch ack ' + wait.notice" />
            } @else if (wait.kind === 'plan') {
              <h3>Plan {{ wait.name }}: {{ wrong[wait.cause] }}</h3>
              <p>Repository: <code>{{ wait.repo }}</code></p>
              <p>File: <code>{{ wait.path }}</code></p>
              <p>Go given: {{ since(wait.since) }}.</p>
              @if (wait.problem) {<p class="text">What is wrong: {{ wait.problem }}.</p>}
              @if (wait.cause === 'unreadable') {
                <p>You: end what stops the read.</p>
              } @else {
                @if (wait.cause === 'prerequisite') {
                  <p>Abandoned, so never to be done: {{ wait.requires.join(', ') }}.</p>
                  <p>You: take it out of the <code>requires</code> of the plan on the trunk, by a commit of yours, then have a new go asked.
                    To give this plan up too, have its go asked as it is, and answer “Not now”.</p>
                } @else if (wait.act) {
                  <p>You: {{ wait.act }}.</p>
                } @else if (wait.problem) {
                  <p>You: have the go asked with the new path of the file if it was moved, else put it back first, by a commit of yours.</p>
                }
                <ng-container *ngTemplateOutlet="asking; context: { $implicit: wait, plan: wait.name }" />
                <p>The answer “Not now” withdraws the go already given.</p>
              }
              @if (wait.problem && !wait.act) {
                <p>If it is gone for good, withdraw the go with this command.@if (!wait.name.includes(':')) {&ngsp;Look on Plans first: with a
                  plan of the same name in another repository, it may withdraw the go of that one.}</p>
                <jc-command [command]="'jorch gate withdraw ' + wait.name" />
              }
            } @else if (wait.kind === 'no-go') {
              <h3>Plan {{ wait.plan }}: its run needs a new go</h3>
              <p>Session: <ng-container *ngTemplateOutlet="who; context: { $implicit: wait, linked: true }" /></p>
              <p>Repository: <code>{{ wait.repo }}</code></p>
              <p>Nothing of this run goes on without a new go of its plan, and it keeps its slot.</p>
              <ng-container *ngTemplateOutlet="asking; context: { $implicit: wait, plan: wait.plan }" />
              <p>Or give the run up: this command closes the session and frees the slot, and the branch is kept. It is also what is left when
                jorch refuses the new go because the file of the plan has changed since the run started.</p>
              <jc-command [command]="'jorch abandon ' + wait.address" />
            } @else {
              <h3>{{ unknown }}</h3>
              <p>You: read <code>jorch status</code>.</p>
            }
          </li>
        } @empty {
          <li>{{ empty('Nothing waits for you.') }}</li>
        }
      </ul>
      <!-- Apart from the list above, and in no count: nothing here waits. -->
      @if (announced()?.length) {
        <div>
          <h3 id="announced" class="apart">Announced, waits for nobody: {{ count(overview()?.announced) }}</h3>
          <ul aria-labelledby="announced">
            @for (one of announced(); track one.gate) {
              <li class="panel" [attr.data-entry]="one.gate" [attr.data-session]="one.address">
                <h4>{{ one.address }} {{ one.name }}&ngsp;<ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('gate.announced', '') }" /></h4>
                <jc-question [of]="one" [session]="one.address" [folds]="true" />
                <p>{{ one.gate }}.@if (one.type !== 'closure') {&ngsp;Plan: {{ one.plan ?? 'none' }}.} Since: {{ since(one.since) }}.</p>
                @if (one.repo) {<p>Repository: <code>{{ one.repo }}</code></p>}
                <p>No question is on screen. To {{ one.type === 'closure' ? 'close' : 'give this go' }}, write “yes to {{ one.gate }}” in the
                  window that this command opens: a bare yes counts only for the last message there.</p>
                <jc-command [command]="'jorch show ' + one.address" />
              </li>
            }
          </ul>
        </div>
      }
    </section>

    <section aria-labelledby="stuck">
      <div class="head"><h2 id="stuck">Stuck: {{ count(overview()?.stuck) }}</h2>
        @if (details().stuck; as detail) {<p>{{ detail }}</p>}</div>
      <ul class="pairs">
        @for (one of stuck(); track one.address) {
          <li class="panel edge" [attr.data-entry]="one.address" [attr.data-session]="one.address">
            <h3><ng-container *ngTemplateOutlet="who; context: { $implicit: one, linked: one.run }" />&ngsp;
              <ng-container *ngTemplateOutlet="pill; context: { $implicit: cause(one.cause) }" /></h3>
            @if (one.cause === 'decision') {<p class="text">Answer to apply: {{ one.text ?? 'unknown' }}</p>}
            @if (one.cause === 'blocked' || one.cause === 'question') {
              @if (one.text) {<jc-folded [text]="one.text" [by]="one.address + ' wrote, as its open points:'" [folds]="true" />}
              @else {<p>Open points: {{ one.text === null ? 'unknown' : 'none' }}</p>}
            }
            @if (one.handover; as handover) {<p>{{ handoverSaying(one.address, handover) }}</p>}
            @if (one.gateOpen) {<p>Its question cannot be answered until it is resumed.</p>}
            @if (one.gateAnswered) {<p>Its question has your answer, which jorch has not counted yet.</p>}
            @if (one.held; as held) {
              <p>Your instruction {{ held.instruction }} is in force: jorch refuses to let the orchestrator resume it, {{ until(held.ends) }}.</p>
            }
            <p [class.below]="one.plan">Plan: @if (one.plan; as name) {<jc-plan-name [name]="name" [address]="one.address" />} @else {none}{{ one.over ? ', its run is over' : '' }}. Last sign of life: {{ since(one.sign) }}.</p>
            <p>Paid by: {{ payers[one.payer] }}</p>
            <p>Next: {{ next[one.next] ?? one.next }}</p>
          </li>
        } @empty {
          <li>{{ empty('Nothing is stuck.') }}</li>
        }
      </ul>
    </section>

    <!-- Two lists, each in two steps: an entry that stays keeps its focus and its selected text. -->
    @for (group of groups; track group.id) {
    <section [attr.aria-labelledby]="group.id">
      <div class="head"><h2 [attr.id]="group.id">{{ group.title }}: {{ count(group.list()) }}</h2>
        @if (group.id === 'at-rest' && details().rest) {<p>{{ details().rest }}</p>}</div>
      @if (group.id === 'working') {
        <!-- No links: the focus would go to this line, and not to the entry of a session. -->
        <p class="slots">{{ slots(overview()?.slots) }}</p>
        @if (overview()?.ahead; as ahead) {
          <p class="slots">You agreed ahead ({{ ahead.gate }}) to the closure of each finished
            {{ ahead.runs ? 'talk, framing or run whose work is all on the trunk' : 'talk or framing' }}, and of each orchestrator
            that has handed its job over, until {{ ahead.ends === null ? 'you take it back' : at(ahead.ends) }}. Not of a session that you
            chose to keep open, nor of one where you have written since it finished. To take it back, run this command in a terminal.</p>
          <jc-command [command]="'jorch gate withdraw ' + ahead.gate" />
        }
        @for (line of quota(); track $index) {<p class="quota">{{ line }}</p>}
      }
      <ul class="pairs">
        @for (one of group.list(); track one.address) {
          <li class="panel" [attr.data-entry]="one.address" [attr.data-session]="one.address">
            <h3><ng-container *ngTemplateOutlet="who; context: { $implicit: one, linked: one.plan !== null }" />&ngsp;
              <ng-container *ngTemplateOutlet="pill; context: {
                $implicit: one.waitsForYes ? mark('run.waits-for-yes', '') : session(one.state) }" /></h3>
            <p>{{ one.type }}{{ one.interactive ? ', interactive' : '' }}</p>
            @if (one.handover; as handover) {<p>{{ handoverSaying(one.address, handover) }}</p>}
            <p>Paid by: {{ payers[one.payer] }}</p>
            <p>Last sign of life: {{ since(one.sign) }}.</p>
            <p>Turn: {{ one.turn === null ? 'unknown' : one.silent ? 'its end was not seen' : one.turn ? 'in progress' : 'none in progress'
              }}. Last prompt: {{ since(one.turnSince) }}.</p>
            @if (one.background !== 0) {<p>Background tasks: {{ one.background ?? 'unknown' }}</p>}
            <p>Last act: {{ one.last ? actWords(one.last.act) + ', ' + since(one.last.at) : 'unknown' }}</p>
            @if (one.inbox !== null) {<p>Inbox, to handle: {{ one.inbox }}</p>}
            @if (one.over) {<p>Plan: <jc-plan-name [name]="one.plan!" [address]="one.address" />, its run is over</p>}
            @if (one.task; as task) {
              <p>Plan: @if (one.plan; as name) {<jc-plan-name [name]="name" [address]="one.address" />} @else {unknown}@if (one.noGo) {&ngsp;<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: planMark('no go') }" />}</p>
              <p>Task: <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('task.' + task.state, task.state) }" />
                @if (task.failures) {&ngsp;Failures: {{ task.failures }}}</p>
              @if (one.integration; as state) {<p>Integration: <ng-container *ngTemplateOutlet="pill; context: {
                $implicit: one.notAccepted ? mark('run.not-accepted', '') : mark('integration.' + state, state) }" /></p>}
              @if (one.report; as report) {<p>Last report: version {{ report.version }}&ngsp;<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: mark('verdict.' + report.verdict, report.verdict) }" />&ngsp;
                @if (report.stale) {it no longer counts}</p>}
            }
          </li>
        } @empty {
          <li>{{ empty(group.none) }}</li>
        }
      </ul>
    </section>
    }

    @if (instructions()?.length) {
      <section aria-labelledby="instructions">
        <h2 id="instructions">Instructions in force: {{ count(overview()?.instructions) }}</h2>
        <!-- No links: the entry of each session, in Working, At rest or Stuck, has it. -->
        <ul>
          @for (one of instructions(); track one.id) {
            <li class="panel" [attr.data-entry]="one.id">
              <h3>{{ one.id }}&ngsp;<ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('instruction.active', 'In force') }" /></h3>
              <p class="text">{{ one.words }}</p>
              <p>Since: <span>{{ one.since === null ? 'unknown' : at(one.since) }}</span>{{ ago(one.since) }}.</p>
              @if (!one.readable) {
                <p>Applies to: <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('', 'cannot be read') }" /></p>
                <p>Scope: {{ one.scope }}. Targets: <code>{{ one.targets[0] }}</code></p>
              } @else if (one.scope === 'all') {
                <p>Applies to: every session, the orchestrator included.</p>
              } @else if (one.scope === 'repo') {
                <p>Applies to: every session of <code>{{ one.targets.join(', ') }}</code>.</p>
              } @else {<p>Applies to the plans: {{ one.targets.join(', ') }}.</p>}
              <p>Blocks: @if (blocks[one.blocks]; as what) {{{ what }}.} @else {<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: mark('', one.blocks) }" />}</p>
              <p>In force {{ until(one.ends) }}.</p>
              @if (one.sessions.length) {
                <details>
                  <summary>{{ acknowledged(one.sessions) }}</summary>
                  @for (session of one.sessions; track session.address) {
                    <p><span>{{ session.address }} {{ session.name }}</span>: {{ session.acknowledged !== null
                      ? 'acknowledged ' : session.owes ? 'not acknowledged yet' : 'nothing to acknowledge'
                      }}<span>{{ session.acknowledged === null ? '' : at(session.acknowledged) }}</span>{{ ago(session.acknowledged) }}</p>
                  }
                </details>
              } @else {<p>No open session is in its scope.</p>}
            </li>
          }
        </ul>
      </section>
    }

    @if (requests()?.length) {
      <section aria-labelledby="requests">
        <h2 id="requests">Requests between sessions: {{ count(overview()?.requests) }}</h2>
        <!-- No links, as in the instructions. What changes is apart from what does not: a selected text stays. -->
        <ul>
          @for (one of requests(); track one.id) {
            <li class="panel" [attr.data-entry]="one.id">
              <h3>{{ one.id }} · {{ one.type }}&ngsp;<ng-container *ngTemplateOutlet="pill; context: {
                $implicit: one.overdue ? mark('request.overdue', '') : mark('message.open', 'Open') }" /></h3>
              <jc-cut-text [cut]="one.text" [by]="'As ' + party(one.from) + ' asks it:'" [folds]="true" />
              @if (one.object) {
                <div class="quote"><p class="by">About, as {{ party(one.from) }} says it:</p><p class="text">{{ one.object }}</p></div>
              } @else if (one.object !== null) {<p>About: none</p>}
              <p>Asked by: <span>{{ party(one.from) }}</span>@if (one.from.closed) {<span>, closed</span>}.</p>
              <p>To answer: <span>{{ party(one.to) }}</span>@if (one.to.closed) {<span>, closed</span>}.</p>
              <p><span>Since: {{ since(one.since) }}.</span>&ngsp;<span>Deadline: {{ at(one.deadline) }}.</span></p>
              <p>Next: {{ answers[one.next] }}</p>
            </li>
          }
        </ul>
      </section>
    }

    <section aria-labelledby="queue">
      <div class="head"><h2 id="queue">Queue: {{ count(overview()?.queue) }}</h2>
        @if (details().queue; as detail) {<p>{{ detail }}</p>}</div>
      <ul class="pairs">
        @for (one of queue(); track planKey(one)) {
          <li class="panel">
            <h3>{{ one.name }}&ngsp;<ng-container *ngTemplateOutlet="pill; context: { $implicit: queueMark(one) }" /></h3>
            <p>File: <code>{{ one.path }}</code></p>
            <p>Repository: <code>{{ one.repo }}</code></p>
            <p>Go given: {{ since(one.since) }}.</p>
            @if (one.held; as held) {
              <p>Waits for: {{ waits.instruction }} {{ held.instruction }}, in force {{ until(held.ends) }}.
                Next: nobody until it ends: jorch refuses the launch to the orchestrator.</p>
            } @else if (one.declined) {<p>Waits for: tomorrow, as you said to wait ({{ one.declined }}). Nothing is asked of you.</p>}
            @else {<p>Waits for: {{ waits[one.wait ?? 'nothing'] }}. Next: {{ movers[one.next] }}.</p>}
            @if (one.problem) {<p class="text">What is wrong: {{ one.problem }}.</p>}
            @if (one.level) {<p>Level asked for: {{ one.level }}</p>}
            @for (before of one.requires; track before.name) {
              <p>Prerequisite {{ before.name }}: @if (before.state; as state) {<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: planMark(state) }" />} @else {no go asked}</p>
            }
            @if (one.told !== null) {<p>Named in the last slot-free notice, written: {{ since(one.told) }}.</p>}
          </li>
        } @empty {
          <li>{{ empty('No plan waits in the queue.') }}</li>
        }
      </ul>
    </section>

    <section aria-labelledby="closed">
      <h2 id="closed">Recently closed: {{ closedCount() }}</h2>
      <ul class="pairs">
        @for (one of closed(); track one.address) {
          <li class="panel" [attr.data-entry]="one.address" [attr.data-session]="one.address">
            <h3><ng-container *ngTemplateOutlet="who; context: { $implicit: one, linked: one.run || one.handover?.role === 'outgoing' }" /></h3>
            <p>Closed: {{ since(one.at ?? null) }}{{ one.how ? ', ' + how[one.how] : '' }}.</p>
            @if (one.handover; as handover) {
              @if (handover.role === 'outgoing') {
                <p>Relieved by <a class="touch" [routerLink]="['/sessions', handover.other]">{{ handover.other }}</a>, which took its run over.</p>
              } @else {
                <p>It never relieved {{ handover.other }}: the handover was given up.</p>
                @if (handover.reason !== null) {<p class="text">What jorch says of it: {{ handover.reason }}</p>}
              }
            } @else {
              @if (one.verdict || !one.how) {<p>Verdict: @if (one.verdict; as verdict) {<ng-container
                *ngTemplateOutlet="pill; context: { $implicit: mark('verdict.' + verdict, verdict) }" />} @else {none}</p>}
              @if (one.range || !one.how) {<p>Merged: @if (one.range; as range) {<code>{{ range.from }}..{{ range.to }}</code>} @else {none}</p>}
            }
            <p>Duration: {{ one.duration === null ? 'unknown' : lasted(one.duration) }}</p>
            @if (one.openPoints) {
              <p>@if (one.run) {<a class="touch" [routerLink]="['/sessions', one.address]" fragment="report">
                <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('closed.open-points', 'open points') }" /></a>} @else {
                <ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('closed.open-points', 'open points') }" />}</p>
            }
          </li>
        } @empty {
          <li>{{ empty('No closed session to show.') }}</li>
        }
      </ul>
    </section>

    @if (relieved()?.length) {
      <section aria-labelledby="relieved">
        <h2 id="relieved">Relieved: {{ count(overview()?.relieved) }}</h2>
        <ul>
          @for (one of relieved(); track one.address) {
            <li class="panel" [attr.data-entry]="one.address" [attr.data-session]="one.address">
              <h3>{{ one.address }} {{ one.name }}&ngsp;<ng-container *ngTemplateOutlet="pill; context: { $implicit: mark('session.relieved', 'relieved') }" /></h3>
              <p>Relieved by {{ one.by ?? 'unknown' }}. It is a former orchestrator: it has no right left, and is not to be resumed.</p>
              <p>It stays open until you close it. Look at its window first, with this command.</p>
              <jc-command [command]="'jorch show ' + one.address" />
              <p>This command, in a terminal, closes it, and its conversation is kept.</p>
              <jc-command [command]="one.command" />
            </li>
          }
        </ul>
      </section>
    }

    <ng-template #asking let-wait let-plan="plan">
      @if (wait.announced) {<p>Its new go is announced: {{ wait.announced }}, below.</p>}
      @if (wait.tell; as tell) {
        <p>You: tell the orchestrator, {{ tell.address }} {{ tell.name }}, in its window: ask a new go for {{ plan }}.</p>
      } @else if (wait.command) {
        <p>You: the last orchestrator is on another repository. Start one on this one, with this command, which closes the other one, and
          tell it: ask a new go for {{ plan }}.</p>
        @if (wait.keyed; as address) {<ng-container *ngTemplateOutlet="keyed; context: { $implicit: address }" />}
        <jc-command [command]="wait.command" />
      } @else {<p>You: once the orchestrator is back, tell it, in its window: ask a new go for {{ plan }}.</p>}
    </ng-template>
    <ng-template #keyed let-address>
      <p>The API key of the orchestrator {{ address }} pays for the new sessions. Put the path of its file, between quotes, in the place of
        <code>&lt;the same key file&gt;</code>: <code>jorch export</code> gives it, as the <code>key_file</code> of {{ address }}. Without this
        option, the Claude Code account pays from then on.</p>
    </ng-template>
    <ng-template #pill let-mark><span jcStatePill [glyph]="mark[0]" [tone]="mark[1]" [word]="mark[2]"></span></ng-template>
    <ng-template #who let-one let-linked="linked">@if (linked) {<a class="touch" [routerLink]="['/sessions', one.address]">{{ one.address }} {{ one.name }}</a>} @else {<span>{{ one.address }} {{ one.name }}</span>}</ng-template>
  `,
  styles: `
    nav { display: grid; grid-template-columns: repeat(5, 1fr); gap: .5rem; padding-top: .5rem; }
    nav button { display: flex; align-items: center; gap: .5rem; min-height: 2.75rem; padding-inline: .5rem; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--soft); font-size: var(--fs-s); font-weight: 600; line-height: 1.3; color: var(--text); white-space: nowrap; cursor: pointer; }
    nav button:hover { border-color: var(--fg); }
    nav .number { color: var(--fg); font-size: 1.25rem; }
    /* In rem, which in a media query is the font size of the browser: 768 and 340 px at the usual one. */
    @media (width < 48rem) {
      nav { gap: .25rem; }
      nav button { flex-direction: column; justify-content: center; gap: 0; min-height: 3.25rem; padding-inline: 0; font-size: var(--fs-xs); }
      nav .number { font-size: 1.05rem; }
    }
    @media (width < 21.25rem) { nav { grid-template-columns: repeat(auto-fit, minmax(4rem, 1fr)); } }
    /* A low window keeps its height for the entries: the line of the connection stays, and each title has its number. */
    @media (height < 30rem) { nav { display: none; } }
    @media (height >= 30rem) { jc-connection { --line-gap: 0px; --line-pad: .3rem; } }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 .75rem; margin: 2rem 0 .5rem; }
    .head > * { margin: 0; }
    .head p { color: var(--text-muted); font-size: var(--fs-s); }
    h2 { margin: 2rem 0 .5rem; font-size: var(--fs-section); }
    h3, h4 { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: 0; font-size: var(--fs); }
    /* Its place to touch is 44 px high, and goes down over the question: on a second line, the link to the session is just above. */
    .type { display: flex; padding-block: 0 1.25rem; margin-block: 0 -1.25rem; }
    .ask { row-gap: .75rem; }
    p.below { margin-top: .75rem; } /* clear of the link or the button above */
    .apart { margin: 1rem 0 .5rem; }
    ul { display: grid; gap: var(--gap); margin: 0; padding: 0; list-style: none; }
    li { min-width: 0; overflow-wrap: anywhere; }
    li.panel { padding: var(--pad); }
    p { margin: .35rem 0 0; }
    .slots { margin-block: 0 .5rem; line-height: 1.5rem; overflow-wrap: anywhere; } /* a whole number of pixels: what is below keeps its place */
    .quota { margin-block: 0 .5rem; line-height: 1.5rem; overflow-wrap: anywhere; }
    .text { white-space: pre-wrap; }
    .note { margin-block: 0 .5rem; color: var(--text-muted); font-size: var(--fs-s); }
    summary { padding-block: .7rem; cursor: pointer; }
    /* In rem as above: 1200 px at the usual size. Every text keeps a line that is read with ease, also in the parts of the page. */
    @media (width >= 75rem) {
      .pairs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      /* A ch is of the font of its element: each one of an entry has its own measure, and none is left to that of a box around it,
         whose font may be larger. A code is inline, so it takes its measure as a box of its line. */
      :host ::ng-deep :is(p, .panel *) { max-width: 75ch; }
      :host ::ng-deep code { display: inline-block; vertical-align: top; }
    }
    a [data-state-pill] { text-decoration: underline; } /* that of the link does not reach into the pill */
  `,
})
export class SessionsPage {
  protected readonly feed = useFeed();
  private readonly document = inject(DOCUMENT);
  private readonly message = messageKeepingFocus(this.feed);
  protected readonly overview = computed(() => this.message()?.overview ?? null);
  protected readonly mark = markOf;
  protected readonly cause = causeMark;
  protected readonly next = NEXT;
  protected readonly key = keyOf;
  protected readonly titled = titled;
  protected readonly unknown = UNKNOWN;
  protected readonly planKey = planKey;
  protected readonly waits = WAITS;
  protected readonly movers = MOVERS;
  protected readonly answers = ANSWERS;
  protected readonly party = (one: Party) => partyName(one, true);
  protected readonly wrong = WRONG;
  protected readonly blocks = BLOCKS;
  protected readonly payers = PAYERS;
  protected readonly handoverSaying = handoverSaying;
  protected readonly lasted = duration;
  protected readonly actWords = actWords;
  protected readonly how = HOW;
  protected readonly waiting = inTwoSteps(() => this.overview()?.waiting, keyOf);
  protected readonly announced = inTwoSteps(() => this.overview()?.announced, (one) => one.gate);
  protected readonly instructions = inTwoSteps(() => this.overview()?.instructions, (one) => one.id, staying);
  protected readonly requests = inTwoSteps(() => this.overview()?.requests, (one) => one.id);
  protected readonly stuck = inTwoSteps(() => this.overview()?.stuck, addressOf);
  protected readonly groups = [
    { id: 'working', title: 'Working', none: 'No session is working.', list: this.inGroup(true) },
    { id: 'at-rest', title: 'At rest', none: 'No session is at rest.', list: this.inGroup(false) },
  ];
  /** The numbers of the titles, by the same count: one place for each group that is always there but Recently closed. */
  protected readonly banner = computed(() => {
    const all = this.overview();
    const [working, resting] = this.groups;
    return ([['waiting', all?.waiting], ['stuck', all?.stuck], ['working', working.list()], ['at-rest', resting.list()], ['queue', all?.queue]] as const)
      .map(([id, list]) => {
        const count = this.count(list as unknown[] | undefined);
        const [glyph, tone, word] = markOf(`group.${id}`, '');
        return { id, glyph, word, count, tone: typeof count === 'number' && count ? tone : 'idle' };
      });
  });
  /** Beside the titles: what tells which group to open first. Empty when nothing is known to say. */
  protected readonly details = computed(() => {
    const all = this.overview();
    const oldest = (word: string, times: (number | null)[] = []) => {
      const known = times.filter((at) => at !== null);
      return known.length ? `${word}: ${duration(this.now() - Math.min(...known))} ago.` : '';
    };
    const mine = all?.queue.filter((one) => this.queueMark(one)[0] === '◆').length;
    return {
      waiting: oldest('Oldest question', all?.waiting.filter((one) => one.kind === 'gate').map((one) => one.since)),
      stuck: oldest('Oldest sign of life', all?.stuck.map((one) => one.sign)),
      rest: oldest('Oldest sign of life', this.groups[1].list()?.map((one) => one.sign)),
      queue: mine ? `Waits for you: ${mine}.` : '',
    };
  });
  protected readonly queue = inTwoSteps(() => this.overview()?.queue, planKey);
  protected readonly quota = computed(() => quotaLines(this.overview()?.quota, (at) => this.at(at)));
  protected readonly closed = inTwoSteps(() => this.overview()?.closed, addressOf);
  protected readonly relieved = inTwoSteps(() => this.overview()?.relieved, addressOf);
  /** Set at each message, and by the page itself, so that durations go on without one. */
  private readonly now = linkedSignal(() => this.feed.now());
  /**
   * A gate does not say whether its session ran a plan, and so has a page (a go is asked by the orchestrator): it did when it has
   * a plan in `running`, or is stuck with a run.
   */
  protected readonly runs = computed(() => new Set([
    ...(this.overview()?.running ?? []).filter((one) => one.plan !== null).map(addressOf),
    ...(this.overview()?.stuck ?? []).filter((one) => one.run).map(addressOf),
  ]));
  /** The entries that wait at the last read, and those that came after the first one: a read without an overview keeps both. */
  protected readonly news = linkedSignal<Message | null, { known: string[] | null; said: { key: string; text: string }[] }>({
    source: () => this.feed.message(),
    computation: (message, previous) => {
      const { known, said } = previous?.value ?? { known: null, said: [] };
      const waiting = message?.overview?.waiting;
      // A reader told "unknown" by another status of the registry has seen no entry: all those of the first read are new.
      if (!waiting) return { known: known ?? (message && message.status !== 'live' ? [] : null), said };
      const keys = waiting.map(keyOf);
      const fresh = known ? waiting.filter((wait) => !known.includes(keyOf(wait))) : [];
      return { known: keys, said: [...said.filter((one) => keys.includes(one.key)), ...fresh.map((wait) => ({ key: keyOf(wait), text: saying(wait) }))] };
    },
  });
  protected readonly said = inTwoSteps(() => this.news().said, (one) => one.key);

  constructor() {
    const title = inject(Title);
    const router = inject(Router);
    effect(() => {
      // The router writes the title of the route at each navigation, also to an anchor of this page.
      router.lastSuccessfulNavigation();
      title.setTitle(waiting() ? `(${waiting()}) ${TITLE}` : TITLE);
    });
    const destroyRef = inject(DestroyRef);
    // In the browser only: the site is written without a clock that runs.
    afterNextRender(() => {
      const timer = setInterval(() => this.now.set(this.feed.clock()), 5000);
      destroyRef.onDestroy(() => clearInterval(timer));
    });
  }

  /** The address stays: with an anchor in it, Back from a run would lead to the title, and not to the place of the reader. */
  protected goTo(id: string): void {
    const title = this.document.getElementById(id)!;
    title.tabIndex = -1; // the next Tab goes to the first entry of the group
    title.focus({ preventScroll: true });
    title.scrollIntoView();
  }

  private inGroup(works: boolean) {
    return inTwoSteps(() => this.overview()?.running.filter((one) => one.works === works), addressOf);
  }

  /** With the number of all the closed sessions, when the page does not show them all. */
  protected closedCount(): number | string {
    const [shown, all] = [this.count(this.overview()?.closed), this.overview()?.closedTotal];
    return typeof shown === 'number' && all !== undefined && all > shown ? `the last ${shown} of ${all}` : shown;
  }

  /** Counted among the sessions that have to acknowledge. */
  protected acknowledged(sessions: Instruction['sessions']): string {
    const due = sessions.filter((one) => one.acknowledged !== null || one.owes);
    return due.length ? `${due.filter((one) => one.acknowledged !== null).length} of ${due.length} acknowledged` : 'nothing to acknowledge';
  }

  /** A group that was never read, or was empty at a read that is not the present one, is not known to be empty. */
  protected count(group: unknown[] | undefined): number | string {
    return group && (group.length || this.feed.state() === 'live') ? group.length : 'unknown';
  }

  protected empty(line: string): string {
    if (!this.overview()) return `Unknown: the registry ${this.feed.readAt() ? 'cannot be read now' : 'has not been read'}.`;
    return this.feed.state() === 'live' ? line : 'Unknown now: nothing was here at the last read.';
  }

  /** An incoming session whose start failed is at rest: its sign is that of the cause. */
  protected session(state: string) {
    return state === 'failed-start' ? causeMark(state) : markOf(`session.${state}`, state);
  }

  protected slots(slots: Slots | undefined): string {
    if (!slots) return 'Slots: unknown';
    const held = slots.holders.map((one) => `${one.address} (${one.plan})`).join(', ');
    return `Slots: ${slots.holders.length} of ${slots.total ?? 'unknown'}${held && `, held by ${held}`}`;
  }

  /** One that can start has its sign also when the human has to restart the orchestrator. */
  protected queueMark({ wait, next }: Queued) {
    return markOf(`queue.${wait === null ? 'start' : next === 'human' && wait !== 'no-slot' ? 'human' : wait}`, wait ?? 'start');
  }

  protected planMark(state: string) {
    return markOf(`plan.${state.replaceAll(' ', '-')}`, state);
  }

  protected until(ends: number | null): string {
    return ends === null ? 'until you lift it: say so in any session of jorch' : `until ${time(ends, this.now())}`;
  }

  protected at(at: number): string {
    return time(at, this.now());
  }

  protected since(at: number | null): string {
    return at === null ? 'unknown' : `${this.at(at)}${this.ago(at)}`;
  }

  /** What follows a time: the duration since then, or nothing without a time. */
  protected ago(at: number | null): string {
    return at === null ? '' : `, ${duration(this.now() - at)} ago`;
  }
}
