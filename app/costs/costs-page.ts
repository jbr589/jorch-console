// `/costs`: what the closed sessions have cost, as docs/live-views.md says: the total with a bar for each day, then a table. What
// the reader has chosen is in the address, and an answer takes neither the focus, the text being typed nor the rows shown.
import { DOCUMENT } from '@angular/common';
import {
  Component, ElementRef, afterEveryRender, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { holds } from '../ideas/ideas';
import { ConnectionLine } from '../live/connection-line';
import { useFeed } from '../live/feed';
import { duration } from '../live/time';
import type { ClosedCost } from '../live/types';
import {
  COLUMNS, Column, PERIODS, ROWS, TYPES, View, amountOf, atLeast, bars, money, paramsOf, reposOf, selected, sorted, sortedBy, sum, viewIn,
  viewOf,
} from './costs';
import { CostsRead } from './costs-read';

const HEADS: Record<Column, string> = { session: 'Session', closed: 'Closed', time: 'Time', cost: 'Cost' };
const PERIOD_WORDS = { 7: '7 days', 14: '14 days', all: 'All' };

@Component({
  selector: 'jc-costs-page',
  imports: [ConnectionLine, RouterLink],
  template: `
    <h1 tabindex="-1">Costs</h1>
    <jc-connection />
    @if (read.unanswered() && feed.state() !== 'disconnected') {
      <p>The server does not answer the read of the costs: close some other tabs of the console.
        @if (data()) {What follows is from an earlier read.}</p>
    }
    @if (read.failed() && data()) {<p>The costs cannot be read now: what follows is from an earlier read.</p>}
    <p class="intro">Amounts are at API prices: not your bill if you pay a subscription. A session counts once it is closed.
      @if (unknown(); as n) {&ngsp;{{ n === 1 ? '1 closed session of this selection has no known amount and is' : n + ' closed sessions of this selection have no known amount and are' }} in no total.}
      @if (undated(); as n) {&ngsp;{{ n === 1 ? '1 closed session has no known date and is' : n + ' closed sessions have no known date and are' }} in the total but in no bar.}
    </p>

    @if (!data()) {
      <p>Unknown: the costs {{ read.failed() || feed.readAt() && !current() ? 'cannot be read now' : 'have not been read' }}.</p>
    } @else if (!data()!.kept) {
      <p>This registry keeps no cost: jorch 0.2.0 or later keeps what each closed session has cost.</p>
    } @else if (!data()!.sessions.length) {
      <p>{{ current() ? 'No session with a conversation is closed yet.' : 'Unknown now: nothing was here at the last read.' }}</p>
    } @else {
      <div class="filters">
        <div class="segments" role="group" aria-label="Period">
          @for (period of periods; track period) {
            <button type="button" class="btn" [attr.aria-pressed]="view().period === period" (click)="choose({ period })">{{ words[period] }}</button>
          }
        </div>
        @if (repos().length > 1) {
          <select aria-label="Repository" (change)="choose({ repo: $any($event.target).value })">
            <option value="" [selected]="!view().repo">Every repository</option>
            @for (repo of repos(); track repo) {<option [value]="repo" [selected]="view().repo === repo">{{ repo }}</option>}
          </select>
        }
        <select aria-label="Type" (change)="choose({ type: $any($event.target).value })">
          <option value="" [selected]="!view().type">Every type</option>
          @for (type of types; track type) {<option [value]="type" [selected]="view().type === type">{{ type }}</option>}
        </select>
        <input type="search" aria-label="Filter by name or address" placeholder="Filter by name" [value]="view().q"
          (input)="choose({ q: $any($event.target).value })">
      </div>

      @if (!shown().length) {
        <p>No closed session matches the period and the filters.</p>
      } @else {
        <section class="panel total" aria-label="Total">
          <p><strong>{{ total() }}</strong>&ngsp;<span>{{ counted() }}</span></p>
          @if (chart().list.length) {
            <p class="unit">One bar for each {{ chart().weekly ? 'week, from Monday' : 'day' }}.</p>
            <div #scroller class="chart" [class.years]="chart().years" role="region" [attr.aria-label]="chart().weekly ? 'Amount of each week' : 'Amount of each day'" tabindex="0">
              <ol>
                @for (bar of chart().list; track bar.from) {
                  <li>
                    <span class="said">{{ bar.said }}</span>
                    &ngsp;@if (bar.height !== null) {<span class="bar" aria-hidden="true" [style.height.rem]="bar.height"></span>}
                    <span class="day">@if (chart().weekly) {<span class="sr-only">week from </span>}{{ barDate(bar.from) }}</span>
                  </li>
                }
              </ol>
            </div>
          }
        </section>

        <section class="panel" aria-label="Sessions">
          <table>
            <thead>
              <tr>
                @for (column of columns; track column) {
                  <th scope="col" [class]="column" [attr.aria-sort]="view().sort !== column ? null : view().order === 'asc' ? 'ascending' : 'descending'">
                    <button type="button" (click)="go(sortedBy(view(), column))">{{ heads[column] }}@if (view().sort === column) {<span aria-hidden="true">&ngsp;{{ view().order === 'asc' ? '▲' : '▼' }}</span>}</button>
                  </th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.address) {
                <tr>
                  <td class="session">
                    @if (row.page) {<a class="touch" [routerLink]="['/sessions', row.address]">{{ row.name }}</a>} @else {<span class="name">{{ row.name }}</span>}
                    {{ ' ' }}<div class="sub">{{ row.type }}@if (row.repo !== null) {&ngsp;· {{ row.repo }}}</div>
                  </td>
                  <td class="closed">@if (row.closedAt === null) {<span aria-hidden="true">—</span><span class="sr-only">unknown</span>} @else {{{ date(row.closedAt) }}}</td>
                  <td class="time">
                    @if (row.minutes === null) {<span aria-hidden="true">—</span><span class="sr-only">unknown</span>} @else {{{ lasted(row.minutes) }}}
                    {{ ' ' }}@if (!row.reopened && estimate(row); as it) {<div class="sub">estimated {{ lasted(it.minutes) }}</div>}
                  </td>
                  <td class="cost">
                    @if (amount(row); as said) {<strong>{{ said }}</strong>} @else {<span aria-hidden="true">—</span><span class="sr-only">unknown</span>}
                    {{ ' ' }}@if (row.reopened) {<div class="sub">reopened</div>} @else if (estimate(row); as it) {<div class="sub">estimated {{ money(it.usd) }}</div>}
                  </td>
                </tr>
              }
            </tbody>
          </table>
          @if (shown().length > limit) {
            <button type="button" class="btn more" (click)="choose({ all: !view().all })">{{ view().all ? 'Show the first ' + limit : 'Show all ' + shown().length }}</button>
          }
        </section>
      }
    }
  `,
  styles: `
    :host { display: block; max-width: 62rem; overflow-wrap: break-word; }
    .intro { color: var(--text-muted); font-size: var(--fs-s); }
    .filters { display: flex; flex-wrap: wrap; gap: .5rem; }
    .filters .btn, select, input, .more { min-height: 2.75rem; }
    .filters .btn { min-width: 2.75rem; font-size: var(--fs-s); }
    select, input { padding-inline: .5rem; border: 1px solid var(--border-strong); border-radius: var(--r-sm); background: var(--surface); color: var(--text); font: inherit; }
    input { flex: 1; min-width: 11rem; }
    input::placeholder { color: var(--text-muted); }
    .panel { margin-top: var(--gap); padding: var(--pad); }
    .total p { margin: 0; }
    .total strong { font-size: var(--fs-title); }
    .total p span, .unit, .sub, .day { color: var(--text-muted); font-size: var(--fs-s); }
    .unit { font-size: var(--fs-xs); }
    /* Positioned, so that the words that are only read, in the bars out of sight, do not widen the page. */
    .chart { position: relative; overflow-x: auto; }
    .chart:focus-visible { outline-offset: -2px; }
    ol { display: flex; gap: .4rem; margin: 0; padding: .5rem 0 0; list-style: none; }
    li { display: flex; flex: 1 0 3.5rem; flex-direction: column; justify-content: flex-end; align-items: center; text-align: center; }
    .said { font-size: var(--fs-xs); line-height: 1.3; }
    .bar { width: 100%; max-width: 3.5rem; min-height: 2px; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--accent); }
    .day { align-self: stretch; border-top: 1px solid var(--border-strong); white-space: pre; }
    .years .day { min-height: calc(2lh + 1px); }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: .45rem .5rem; text-align: start; vertical-align: top; }
    tbody tr { border-top: 1px solid var(--border); }
    thead tr { border-bottom: 1px solid var(--border-strong); }
    th.time, th.cost, td.time, td.cost { text-align: end; }
    th button { min-width: 2.75rem; min-height: 2.75rem; padding: 0; border: 0; background: none; color: var(--text-muted); font-size: var(--fs-s); font-weight: 600; white-space: nowrap; cursor: pointer; }
    th button:hover { color: var(--text); }
    th.time button, th.cost button { text-align: end; }
    td.session { width: 40%; overflow-wrap: anywhere; }
    .session a, .name { font-weight: 600; }
    .sub { line-height: 1.4; }
    .more { margin-top: .5rem; }
    @media (width < 480px) { .panel { padding-inline: .5rem; } th, td { padding-inline: .2rem; font-size: var(--fs-s); } th button { font-size: var(--fs-xs); } td.session { width: 34%; } }
  `,
})
export class CostsPage {
  protected readonly feed = useFeed();
  protected readonly read = inject(CostsRead);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  protected readonly periods = PERIODS;
  protected readonly types = TYPES;
  protected readonly columns = COLUMNS;
  protected readonly heads = HEADS;
  protected readonly words = PERIOD_WORDS;
  protected readonly limit = ROWS;
  protected readonly money = money;
  protected readonly sortedBy = sortedBy;
  /** As the address asks: set at once by the reader, and by each address that the browser goes to. */
  private readonly asked = signal(viewOf(() => null));
  private held: HTMLElement | null = null; // what has the focus while an answer is written

  protected readonly data = computed(() => {
    const data = this.read.data();
    // Noted before it is written: a row that moves loses the focus.
    const active = this.document.activeElement as HTMLElement | null;
    this.held = active && this.host.contains(active) ? active : null;
    // Forgotten once it is written, or the focus would come back to a reader who has left the place.
    queueMicrotask(() => (this.held = null));
    return data;
  });
  protected readonly current = computed(() => this.feed.state() === 'live' && !this.read.failed() && !this.read.unanswered());
  private readonly sessions = computed(() => this.data()?.sessions ?? []);
  protected readonly repos = computed(() => reposOf(this.sessions()));
  protected readonly view = computed(() => viewIn(this.asked(), this.repos()));
  protected readonly shown = computed(() => selected(this.sessions(), this.view(), this.feed.now(), holds));
  protected readonly rows = computed(() => {
    const rows = sorted(this.shown(), this.view());
    return this.view().all ? rows : rows.slice(0, ROWS);
  });
  protected readonly unknown = computed(() => this.shown().filter((one) => amountOf(one) === null).length);
  // Only All holds them; one without a known amount is in no total.
  protected readonly undated = computed(() => this.shown().filter((one) => one.closedAt === null && amountOf(one) !== null).length);
  protected readonly total = computed(() => {
    const { usd, atLeast } = sum(this.shown());
    return usd === null ? 'unknown' : money(usd, true, atLeast);
  });
  protected readonly counted = computed(() => {
    const count = this.shown().length;
    const { period } = this.view();
    return `${count} ${count === 1 ? 'session' : 'sessions'} closed ${period === 'all' ? 'in all' : `in the last ${period} days`}`;
  });
  protected readonly chart = computed(() => {
    const { weekly, list } = bars(this.sessions(), this.shown(), this.view().period, this.feed.now());
    const most = Math.max(...list.map((bar) => bar.usd ?? 0));
    return {
      weekly,
      // Every label then has room for a second line, or the bars would not stand on one line.
      years: list.some(({ from }) => this.barDate(from).includes('\n')),
      list: list.map(({ from, count, usd, atLeast }) => ({
        from,
        said: !count ? 'none' : usd === null ? 'unknown' : money(usd, true, atLeast),
        height: usd === null ? null : most ? (8 * usd) / most : 0, // in rem
      })),
    };
  });
  // What the bars stand for: they are opened at the last one when it changes, and not at each message.
  private readonly slots = computed(() => `${this.view().period} ${this.chart().list.length} ${this.chart().list[0]?.from}`);

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((map) => this.asked.set(viewOf((name) => map.get(name))));
    effect(() => {
      // None on the server that writes the site.
      if (this.feed.message()) untracked(() => this.read.read());
    });
    afterRenderEffect(() => {
      this.slots();
      const scroller = this.scroller()?.nativeElement;
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    });
    afterEveryRender(() => {
      if (!this.held || this.held === this.document.activeElement) return;
      // A row that has left the first ones is gone: the button that shows all, else the title.
      const next = this.held.isConnected ? this.held
        : this.host.querySelector<HTMLElement>('.more') ?? this.host.querySelector<HTMLElement>('h1');
      next?.focus({ preventScroll: true });
    });
  }

  protected choose(change: Partial<View>): void {
    this.go({ ...this.view(), ...change });
  }

  /** Writes the view in the address, in the place of the one there, and without a move of the page. */
  protected go(view: View): void {
    this.asked.set(view);
    this.router.navigate([], { relativeTo: this.route, queryParams: paramsOf(view), replaceUrl: true, scroll: 'manual' });
  }

  protected date(at: number): string {
    const year = new Date(at).getFullYear() === new Date(this.feed.now()).getFullYear() ? undefined : 'numeric';
    return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year });
  }

  /** The date under a bar: a bar is narrow, so the year, when there is one, is on a line of its own. */
  protected barDate(at: number): string {
    return this.date(at).replace(/ (?=\d{4}$)/, '\n');
  }

  protected lasted(minutes: number): string {
    return duration(minutes * 60_000);
  }

  protected estimate({ estimate }: ClosedCost): { minutes: number; usd: number } | null {
    return estimate && typeof estimate === 'object' ? estimate : null;
  }

  protected amount(row: ClosedCost): string | null {
    const usd = amountOf(row);
    return usd === null ? null : money(usd, false, atLeast(row));
  }
}
