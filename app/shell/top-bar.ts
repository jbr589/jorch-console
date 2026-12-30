// The fixed bar, one row: brand, views, settings. It measures its own height, so that the content clears it.
import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationError, NavigationSkipped, NavigationStart, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { waiting } from '../live/waiting';
import { ThemeControl } from './theme';

@Component({
  selector: 'jc-top-bar',
  imports: [RouterLink, ThemeControl],
  template: `
    <header class="bar" #bar>
      <div class="row">
        <a class="brand" routerLink="/">jorch <span>console</span></a>
        <nav aria-label="Views">
          <ul>
            <li><a routerLink="/" [attr.aria-current]="onConcepts() ? 'page' : null">Concepts</a></li>
            <li><a routerLink="/sessions" [attr.aria-current]="onSessions() ? 'page' : null">Sessions{{ waiting() ? ' (' + waiting() + ')' : '' }}</a></li>
            <li><a routerLink="/plans" [attr.aria-current]="onPlans() ? 'page' : null">Plans</a></li>
            <li><a routerLink="/ideas" [attr.aria-current]="onIdeas() ? 'page' : null">Ideas</a></li>
            <li><a routerLink="/costs" [attr.aria-current]="onCosts() ? 'page' : null">Costs</a></li>
          </ul>
        </nav>
        <button class="btn toggle" #toggle type="button" title="Display settings" aria-controls="display-settings"
          [attr.aria-expanded]="open()" (click)="open.set(!open())">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M2 4h12M2 8h12M2 12h12M6 2v4M10 6v4M5 10v4" />
          </svg>
          <span class="sr-only">Display settings</span>
        </button>
      </div>
      <!-- The live pages and the concept pages are loaded on demand: said here, in view wherever the reader is. -->
      <div role="alert">@if (failed()) {<p>The page you asked for could not be loaded. If the server has stopped, start it with npm start, then click again. If it still fails, the site was built again: reload this page.</p>}</div>
      <div class="settings" id="display-settings" [hidden]="!open()" (keydown.escape)="close()">
        <jc-theme-control />
      </div>
    </header>
  `,
  styles: `
    .bar { position: fixed; inset: 0 0 auto; z-index: 60; background: var(--surface); border-bottom: 1px solid var(--border); }
    .row { display: flex; align-items: center; gap: 1rem; min-height: calc(3.25rem - 1px); padding: .3rem 1.25rem; }
    .brand { flex: none; font-size: var(--fs-brand); font-weight: 650; letter-spacing: .01em; text-decoration: none; }
    .brand span { color: var(--accent-text); }
    nav { flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
    ul { display: flex; gap: .25rem; margin: 0; padding: 0; list-style: none; }
    li { display: inline-flex; flex: none; align-items: center; min-height: 2rem; white-space: nowrap; }
    nav a { display: inline-flex; align-items: center; min-height: 2rem; padding: .3rem .6rem; border-radius: var(--r-pill); color: var(--text-muted); font-size: .875rem; text-decoration: none; }
    nav a:hover { background: var(--surface-2); color: var(--text); }
    nav a[aria-current="page"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 600; text-decoration: underline 3px; text-underline-offset: .35em; }
    nav a:focus-visible { outline-offset: -2px; }
    .toggle { flex: none; width: 2rem; padding: 0; }
    [role="alert"] p { margin: 0; padding: .35rem 1.25rem; border-top: 1px solid var(--border); background: var(--surface-2); font-size: var(--fs-s); }
    .settings { display: flex; justify-content: flex-end; padding: .35rem 1.25rem; border-top: 1px solid var(--border); }
    .settings[hidden] { display: none; }
    /* The five views are whole from 360 px: the brand, which leads where the first one does, gives them its room. */
    @media (width < 640px) { .brand { display: none; } }
    @media (width < 480px) { .row { gap: .4rem; padding-inline: .75rem; } .settings { padding-inline: .75rem; } }
    @media (width < 480px) { ul { gap: 0; } nav a { padding-inline: .2rem; font-size: var(--fs-xs); } }
  `,
})
export class TopBar {
  private readonly router = inject(Router);
  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly toggle = viewChild.required<ElementRef<HTMLButtonElement>>('toggle');
  protected readonly open = signal(false);
  protected readonly waiting = waiting;
  /** Whether the last navigation could not load its page. */
  protected readonly failed = toSignal(this.router.events.pipe(
    filter((event) => event instanceof NavigationStart || event instanceof NavigationSkipped || event instanceof NavigationError),
    map((event) => event instanceof NavigationError)), { initialValue: false });
  private readonly url = computed(() => this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? '');
  /** "Concepts" stays the current view on its home and on every page under `/concepts/`. */
  protected readonly onConcepts = computed(() => /^\/($|[?#]|concepts([/?#]|$))/.test(this.url()));
  protected readonly onSessions = computed(() => /^\/sessions([/?#]|$)/.test(this.url()));
  protected readonly onPlans = computed(() => /^\/plans([?#]|$)/.test(this.url()));
  protected readonly onIdeas = computed(() => /^\/ideas([?#]|$)/.test(this.url()));
  protected readonly onCosts = computed(() => /^\/costs([?#]|$)/.test(this.url()));

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const bar = this.bar().nativeElement;
      const observer = new ResizeObserver(() => root.style.setProperty('--bar-h', `${bar.offsetHeight}px`));
      observer.observe(bar, { box: 'border-box' });
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected close(): void {
    this.open.set(false);
    this.toggle().nativeElement.focus();
  }
}
