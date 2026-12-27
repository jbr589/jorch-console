// `/ideas`: the ideas of each repository, as docs/live-views.md says. They are asked for again at each message of the feed,
// and an answer takes nothing from the reader: the filter, the focus, a selection, the opened texts and the ticks stay.
import { NgTemplateOutlet } from '@angular/common';
import {
  Component, DestroyRef, ElementRef, Injector, afterNextRender, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { ConnectionLine } from '../live/connection-line';
import { useFeed } from '../live/feed';
import type { Idea, IdeaRepo, Ideas } from '../live/types';
import { Command } from '../ui/command';
import { captureLine, dropLine, hasBox, matches } from './ideas';

// A browser holds six connections to a server, one for each open tab of the console: a read may wait for ever for a free one.
const READ_LIMIT = 10_000;

// A path can pass to another repository: nothing ticked follows it once the registry has another first commit or short name for it.
const keyOf = (repo: IdeaRepo, idea: Idea) => `${repo.key}\n${idea.name}`;

interface Shown extends Idea { key: string; box: boolean; day: string; titled: boolean; heading: string }

@Component({
  selector: 'jc-ideas-page',
  imports: [Command, ConnectionLine, NgTemplateOutlet],
  template: `
    <h1>Ideas</h1>
    <jc-connection />
    @if (unanswered() && feed.state() !== 'disconnected') {
      <p>The server does not answer the read of the ideas: close some other tabs of the console.
        @if (data()) {What follows is from an earlier read.}</p>
    }
    @if (failed() && data()) {<p>The ideas cannot be read now: what follows is from an earlier read.</p>}
    <p>Open ideas: {{ total() }}</p>
    <!-- Its room is kept: the filter does not move under the finger at the first letter. -->
    <p class="shown">@if (filter().trim()) {Open ideas shown by the filter: {{ matching() }}}</p>
    <label class="filter panel">Filter <input type="search" [value]="filter()" (input)="filter.set($any($event.target).value)"></label>

    @for (repo of groups(); track repo.path) {
      <section [attr.aria-label]="repo.several ? repo.title : 'Ideas'">
        @if (repo.several) {<h2><code>{{ repo.title }}</code>: {{ repo.number }} open</h2>}
        @if (repo.problem) {<p class="text">What is wrong: {{ repo.problem }}.</p>}
        @if (repo.days) {<p class="text">The days cannot be read: {{ repo.days }}.</p>}
        @if (!repo.total) {
          @if (!repo.read) {<p>Unknown: the ideas of this repository have not been read.</p>}
          @else if (repo.problem || !current()) {<p>Unknown now: nothing was here at the last read.</p>}
          @else {
            <p>No idea yet.</p>
            @if (repo.acts === repo.path) {<jc-command [command]="repo.capture" />}
          }
        }
        @if (repo.elsewhere) {
          <p><code>jorch idea</code> acts on <code>{{ repo.acts }}</code> alone: no idea of this repository can be ticked.</p>
        }
        <ul>
          @for (idea of repo.open; track idea.key) {
            <ng-container *ngTemplateOutlet="entry; context: { $implicit: idea }" />
          }
        </ul>
        @for (list of repo.folded; track list.word) {
          <details>
            <summary>{{ list.word }}: {{ list.total }}</summary>
            <ul>
              @for (idea of list.ideas; track idea.key) {
                <ng-container *ngTemplateOutlet="entry; context: { $implicit: idea }" />
              }
            </ul>
          </details>
        }
      </section>
    } @empty {
      @if (!data()) {<p>Unknown: the ideas {{ failed() || feed.readAt() && !current() ? 'cannot be read now' : 'have not been read' }}.</p>}
      @else if (current()) {
        <p>No idea yet: jorch knows no repository. Start an orchestrator on one first, with this command.</p>
        <jc-command command="jorch start <repository> --permission-mode <mode>" />
      } @else {<p>Unknown now: nothing was here at the last read.</p>}
    }

    <!-- There before the first tick, to be announced then; an update leaves its words as they are. -->
    <div class="sr-only" role="status">{{ lines().length ? 'The line to copy is at the bottom of the window.' : '' }}</div>
    @if (lines().length) {
      <!-- It takes the focus, for the keyboard to scroll it. -->
      <div #dock class="dock" role="region" aria-label="Lines to copy" tabindex="0">
        @for (repo of lines(); track repo.path) {
          <p>To set aside {{ repo.ticked }} ticked {{ repo.ticked === 1 ? 'idea' : 'ideas' }}@if (repo.name) {&ngsp;of <code>{{ repo.name }}</code>},
            run this in a terminal, with jorch 0.2.0 or later:</p>
          <jc-command [command]="repo.line!" />
        }
      </div>
    }

    <ng-template #entry let-idea>
      <li class="panel" [class.open]="opened().has(idea.key)" [attr.data-idea]="idea.key" [attr.data-list]="idea.state">
        <div class="head">
          @if (idea.box) {
            <input type="checkbox" [checked]="ticked().has(idea.key)" (change)="tick(idea.key)"
              [attr.aria-label]="'To set aside: ' + idea.heading">
          }
          <button type="button" [attr.aria-expanded]="opened().has(idea.key)" (click)="toggle(idea.key)">
            <svg aria-hidden="true" viewBox="0 0 16 16"><path [attr.d]="opened().has(idea.key) ? 'M3 6l5 5 5-5' : 'M6 3l5 5-5 5'" /></svg>
            <span>{{ idea.heading }}</span>
          </button>
        </div>
        <p class="facts"><span>{{ idea.day }}</span>@if (idea.source === 'human') {<span>by you</span>}
          @if (idea.titled && opened().has(idea.key)) {<code>{{ idea.name }}</code>}</p>
        @if (idea.title === null) {<p>jorch did not write this file in its form.</p>}
        @if (opened().has(idea.key) && texts().get(idea.key); as held) {
          @if (held.text === null) {<p>This text cannot be read now.</p>}
          @else if (held.text) {<p class="text">{{ held.text }}</p>}
          @else {<p>It has no text.</p>}
        }
      </li>
    </ng-template>
  `,
  host: { '(click)': 'click($event.target)', '(focusin)': 'watch()', '(window:scroll)': 'watch()', '(window:resize)': 'watch()' },
  styles: `
    /* The end of the page can be read above what is at the bottom of the window. */
    :host { display: block; max-width: 56rem; padding-bottom: var(--dock-h); overflow-wrap: anywhere; }
    h2 { margin: 2rem 0 .5rem; font-size: var(--fs-section); }
    p, details { margin: .4rem 0 0; }
    .shown { min-height: 1.5em; margin: 0; }
    .filter { display: flex; align-items: center; gap: .5rem; max-width: 28rem; margin-top: .4rem; padding-inline-start: var(--pad); }
    .filter input { flex: 1; min-width: 0; min-height: 2.75rem; padding-inline: .5rem; border: 0; background: transparent; color: var(--text); font: inherit; }
    /* The panel clips its corners: those of the input, and of its outline, are as round at that end. */
    .filter input { border-radius: var(--r-sm) var(--r-lg) var(--r-lg) var(--r-sm); }
    .filter input:focus-visible { outline-offset: -2px; }
    ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); margin: .5rem 0 0; padding: 0; list-style: none; }
    ul:empty { display: none; }
    li.panel { padding: 0 var(--pad) var(--pad); }
    li.panel:not(.open) { padding-bottom: .35rem; }
    .head { display: flex; align-items: center; gap: .5rem; }
    input[type="checkbox"] { flex: none; width: 1.5rem; height: 1.5rem; margin: 0; }
    /* To the right edge of the card, which would clip an outline around it. */
    .head button { display: flex; flex: 1; align-items: center; gap: .4rem; min-width: 0; min-height: 2.75rem; margin-inline-end: calc(-1 * var(--pad)); padding: .5rem var(--pad) .5rem 0; border: 0; background: none; color: var(--text); font-weight: 600; text-align: start; overflow-wrap: anywhere; cursor: pointer; user-select: text; }
    /* Around the words: around the button, it would cross the facts that stand in its foot. */
    .head button:focus-visible { outline: none; }
    .head button:focus-visible span { outline: 2px solid var(--accent); outline-offset: 0; border-radius: var(--r-sm); }
    .head button:hover { color: var(--accent-text); }
    .head svg { flex: none; width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-width: 2; }
    .head button span { min-width: 0; }
    .facts { display: flex; flex-wrap: wrap; gap: 0 1rem; margin: 0; color: var(--text-muted); font-size: var(--fs-s); line-height: 1.4; }
    /* A folded card is low: its facts stand in the foot of the place to touch, which goes down to the foot of the card (the card
       clips what goes further), also under the box. A touch on the facts goes to it. */
    li:not(.open) .facts { position: relative; margin-top: -.5rem; pointer-events: none; }
    li:not(.open) .head button { position: relative; }
    li:not(.open) .head button::after { content: ''; position: absolute; inset: 100% 0 auto -100vw; height: 100vh; }
    .facts code, .text { white-space: pre-wrap; }
    summary { min-height: 1.5rem; cursor: pointer; }
    .dock { position: fixed; inset: auto 0 0; z-index: 50; max-height: 40dvh; overflow-y: auto; padding: .25rem max(1.25rem, (100% - 1480px) / 2 + 1.25rem) .75rem; border-top: 1px solid var(--border-strong); background: var(--surface); }
    .dock:focus-visible { outline-offset: -2px; }
    @media (width < 480px) { .dock { padding-inline: .75rem; } }
  `,
})
export class IdeasPage {
  protected readonly feed = useFeed();
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly dock = viewChild<ElementRef<HTMLElement>>('dock');
  protected readonly data = signal<Ideas | null>(null);
  /** The registry could not be read at the last answer; a busy one tells nothing. */
  protected readonly failed = signal(false);
  protected readonly unanswered = signal(false);
  protected readonly filter = signal('');
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());
  protected readonly opened = signal<ReadonlySet<string>>(new Set());
  /** By idea, the last text asked for; null when it could not be had. */
  protected readonly texts = signal<ReadonlyMap<string, { revision: string; text: string | null }>>(new Map());
  private readonly asked = new Set<string>(); // the ideas whose text is on its way
  private etag: string | null = null; // the value of the answer shown, for the server
  private reading = false;
  private again = false;
  private gone = false;
  /** At the last look: what had the focus, its end in the page, where the bar began, and whether it was in view above this. */
  private was: { active: Element; end: number; edge: number; seen: boolean } | null = null;

  protected readonly current = computed(() => this.feed.state() === 'live' && !this.failed() && !this.unanswered());

  protected readonly groups = computed(() => {
    const repos = this.data()?.repos ?? [];
    const filter = this.filter();
    return repos.map((repo) => {
      const ideas: Shown[] = repo.ideas.map((idea) => {
        const title = idea.title?.trim(); // of spaces alone, it is none
        return { ...idea, key: keyOf(repo, idea), box: hasBox(idea, repo), day: day(idea.at), titled: !!title, heading: title || idea.name };
      });
      const of = (state: Idea['state']) => ideas.filter((idea) => idea.state === state);
      const shown = (list: Shown[]) => list.filter((idea) => matches({ ...idea, title: idea.heading }, filter));
      const open = of('open');
      const ticked = open.filter((idea) => idea.box && this.ticked().has(idea.key));
      return {
        ...repo, several: repos.length > 1, total: ideas.length, number: repo.problem || !repo.read ? 'unknown' : open.length,
        open: shown(open), elsewhere: open.length > 0 && repo.acts !== null && repo.acts !== repo.path,
        // Also those that the filter hides.
        ticked: ticked.length, line: ticked.length ? dropLine(ticked.map((idea) => idea.name), repo.name) : null, capture: captureLine(repo.name),
        folded: (['framed', 'abandoned'] as const).map((state) => ({
          word: state === 'framed' ? 'Framed' : 'Set aside', total: of(state).length, ideas: shown(of(state)),
        })).filter((list) => list.total),
      };
    });
  });

  protected readonly lines = computed(() => this.groups().filter((repo) => repo.line));

  protected readonly total = computed(() => {
    if (!this.data()) return 'unknown';
    const groups = this.groups();
    const read = groups.filter((repo) => typeof repo.number === 'number');
    const left = groups.length - read.length;
    const number = read.reduce((sum, repo) => sum + Number(repo.number), 0);
    // A zero that is not of the present read is not known to be one.
    if ((left && !read.length) || (!number && !this.current())) return 'unknown';
    if (!left) return `${number}`;
    return `${number}, without ${left} ${left === 1 ? 'repository' : 'repositories'} that cannot be read`;
  });

  protected readonly matching = computed(() => (this.data() ? this.groups().reduce((sum, repo) => sum + repo.open.length, 0) : 'unknown'));

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
    effect(() => {
      // None on the server that writes the site.
      if (this.feed.message()) untracked(() => this.read());
    });
    // The height of what is at the bottom is room to keep there, as the line of the connection does at the top.
    afterRenderEffect((onCleanup) => {
      const dock = this.dock()?.nativeElement;
      if (!dock) return;
      // At once, and when the height of what is at the bottom changes, or that of the page above it, which moves what it holds.
      const observer = new ResizeObserver(() => this.watch());
      observer.observe(dock);
      // Its content only: the room kept is its padding.
      observer.observe(this.host);
      onCleanup(() => {
        observer.disconnect();
        dock.ownerDocument.documentElement.style.removeProperty('--dock-h');
      });
    });
  }

  // Some browsers give no focus to a box at a click or a touch, but to what is around the page: it is given here, without a scroll,
  // for the box to be kept in view.
  protected click(target: EventTarget | null): void {
    if (target instanceof HTMLInputElement && !this.host.contains(document.activeElement)) target.focus({ preventScroll: true });
    this.watch(true);
  }

  /**
   * Keeps above the bar what has the focus, at each event that may have moved one of the two. When the end of the first in the
   * page, or the edge of the bar, is not where it was, the page, the bar or the window has changed, and what was in view is
   * brought back. When both are where they were, the reader has scrolled, and it is left there. A `scroll` event may come
   * before the observer: it is judged the same way. A click brings back what is on the screen even in part, also once the bar
   * that it makes comes: a box that the window cuts, ticked by a click or Space, is in view then.
   */
  protected watch(clicked = false): void {
    const dock = this.dock()?.nativeElement;
    // The room to keep, as the line of the connection does at the top, with that of the outline of the focus.
    if (dock) document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight + 8}px`);
    const active = document.activeElement!;
    const { top, bottom } = active.getBoundingClientRect();
    const end = bottom + scrollY;
    const edge = dock ? dock.getBoundingClientRect().top : innerHeight;
    const { was } = this;
    const moved = was?.active === active && (Math.abs(end - was.end) > .5 || edge !== was.edge);
    const back = !!dock && bottom > edge && (clicked ? top < innerHeight : moved && was!.seen);
    if (back) active.scrollIntoView({ block: 'nearest' });
    // A scroll is of whole pixels.
    this.was = { active, end, edge, seen: back || (bottom > 0 && (clicked ? top < edge : bottom <= edge + .5)) };
  }

  protected toggle(key: string): void {
    this.opened.update((opened) => new Set(opened.has(key) ? [...opened].filter((one) => one !== key) : [...opened, key]));
    this.readTexts();
  }

  protected tick(key: string): void {
    this.ticked.update((ticked) => new Set(ticked.has(key) ? [...ticked].filter((one) => one !== key) : [...ticked, key]));
  }

  // One read at a time: a slow one would else hold the connections that the browser has.
  private async read(): Promise<void> {
    this.again = true;
    if (this.reading) return;
    this.reading = true;
    while (this.again && !this.gone) {
      this.again = false;
      await this.ask();
      this.readTexts();
    }
    this.reading = false;
  }

  private async ask(): Promise<void> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT);
    try {
      const headers: HeadersInit = this.etag ? { 'if-none-match': this.etag } : {};
      const response = await fetch('/api/ideas', { headers, signal: limit.signal });
      this.unanswered.set(false);
      if (response.status === 304) this.failed.set(false);
      else if (response.ok) {
        this.show(await response.json());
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

  private show(ideas: Ideas): void {
    this.keepingPlace(() => {
      this.data.set(ideas);
      this.failed.set(false);
      const all = ideas.repos.flatMap((repo) => repo.ideas.map((idea) => ({ key: keyOf(repo, idea), box: hasBox(idea, repo) })));
      // An idea that loses its box is not ticked again when the box comes back.
      const boxes = new Set(all.filter((one) => one.box).map((one) => one.key));
      this.ticked.update((ticked) => new Set([...ticked].filter((key) => boxes.has(key))));
      const there = new Set(all.map((one) => one.key));
      this.opened.update((opened) => new Set([...opened].filter((key) => there.has(key))));
    });
  }

  /** The text of each opened idea that is not at hand: a new revision, or a read that failed. */
  private readTexts(): void {
    for (const repo of this.data()?.repos ?? []) {
      for (const idea of repo.ideas) {
        const key = keyOf(repo, idea);
        const held = this.texts().get(key);
        if (!this.opened().has(key) || this.asked.has(key) || (held?.revision === idea.revision && held.text !== null)) continue;
        this.asked.add(key);
        this.readText(idea.revision).then((text) => {
          this.asked.delete(key);
          this.keepingPlace(() => this.texts.update((texts) => new Map(texts).set(key, { revision: idea.revision, text })));
        });
      }
    }
  }

  private async readText(revision: string): Promise<string | null> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), READ_LIMIT);
    try {
      const response = await fetch(`/api/ideas/${revision}`, { signal: limit.signal });
      // Without the empty lines around it.
      return response.ok ? (await response.text()).replace(/^\n+|\n+$/g, '') : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // Writing an answer may move an entry, which takes its focus and its selected text away, or remove what had the focus.
  private keepingPlace(write: () => void): void {
    // A text may come after the reader has left: nothing to keep, and the injector of the page is gone.
    if (this.gone) return;
    const active = document.activeElement as HTMLElement | null;
    const held = active && this.host.contains(active) ? active : null;
    const key = held?.closest<HTMLElement>('[data-idea]')?.dataset['idea'];
    const list = held?.closest<HTMLElement>('[data-list]')?.dataset['list'];
    const seen = this.was?.seen; // of what has the focus, before it may be given again
    const selection = document.getSelection();
    const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = selection && !selection.isCollapsed ? selection : {};
    write();
    afterNextRender(() => {
      // A text may have become shorter than what was selected in it.
      const kept = (node: Node | null | undefined, offset: number) =>
        !!node && this.host.contains(node) && offset <= (node instanceof CharacterData ? node.length : node.childNodes.length);
      if (kept(anchorNode, anchorOffset) && kept(focusNode, focusOffset)) {
        selection!.setBaseAndExtent(anchorNode!, anchorOffset, focusNode!, focusOffset);
      }
      if (!held) return;
      // It has kept the focus, or the reader has put it elsewhere: what was written may have moved it, at the same height.
      if (document.activeElement && document.activeElement !== document.body) return this.watch();
      const entry = [...this.host.querySelectorAll<HTMLElement>('[data-idea]')].find((one) => one.dataset['idea'] === key);
      const state = this.data()?.repos.flatMap((repo) => repo.ideas.map((idea) => ({ key: keyOf(repo, idea), state: idea.state })))
        .find((one) => one.key === key)?.state;
      // The same place, else the title of its idea in the same list, else the summary of the list that has it now, else the filter.
      const next = held.isConnected ? held
        : entry && entry.dataset['list'] === list ? entry.querySelector('button')
          : state && state !== 'open' ? this.summaryOf(key!, state) : null;
      // Given again, not moved: the page follows it only to a place that is on the screen, never to one far away.
      this.was = null;
      (next ?? this.host.querySelector<HTMLElement>('input[type="search"]'))?.focus({ preventScroll: true });
      if (seen) this.watch(true);
    }, { injector: this.injector });
  }

  /** The summary of the folded list of the state `state`, in the group of the idea `key`. */
  private summaryOf(key: string, state: Idea['state']): HTMLElement | null {
    const group = this.groups().findIndex((repo) => key.startsWith(`${repo.key}\n`));
    const word = state === 'framed' ? 'Framed' : 'Set aside';
    return [...this.host.querySelectorAll('section')[group]?.querySelectorAll('summary') ?? []]
      .find((one) => one.textContent!.startsWith(word)) ?? null;
  }
}

/** The day when an idea came to the trunk. */
function day(at: number | null): string {
  return at === null ? 'day unknown' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
