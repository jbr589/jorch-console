// `/concepts/<id>`: the list of the pages, one page with its states and kinds as tiles, and the way to its neighbours.
import { DOCUMENT } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { StatePill } from '../ui/state-pill';
import { Blocks, Page } from './blocks';
import { CONCEPTS } from './content.generated';
import { MARKS } from './marks';

const PAGES = [{ path: '/', title: 'Introduction' }, ...CONCEPTS.map(({ id, title }) => ({ path: `/concepts/${id}`, title }))];

@Component({
  selector: 'jc-concept-page',
  imports: [Blocks, RouterLink, StatePill],
  template: `
    <div class="layout">
      <nav class="list" aria-label="Concept pages">
        <ul>
          @for (item of pages; track item.path) {
            <li><a [routerLink]="item.path" [attr.aria-current]="item.path === path ? 'page' : null">{{ item.title }}</a></li>
          }
        </ul>
      </nav>
      <article class="prose">
        <h1>{{ page.title }}</h1>
        <jc-blocks [blocks]="page.lead" />
        @for (section of page.sections; track section.id) {
          <h2 [id]="section.id">{{ section.title }}</h2>
          <jc-blocks [blocks]="section.blocks" />
          @if (section.entries.length) {
            <ul class="tiles">
              @for (entry of section.entries; track entry.id) {
                <li class="panel tile">
                  <h3 [id]="entry.id">
                    @if (section.id === 'states') {
                      <span jcStatePill [tone]="marks[page.id + '.' + entry.id][1]" [glyph]="marks[page.id + '.' + entry.id][0]"
                        [word]="entry.name"></span>
                    } @else {
                      <code>{{ entry.name }}</code>
                    }
                  </h3>
                  <jc-blocks [blocks]="entry.blocks" />
                  <a class="copy" [routerLink]="path" [fragment]="entry.id" (click)="copy(entry.id)">Copy link to {{ entry.name }}</a>
                  <span class="result" role="status">
                    @if (copied()?.id === entry.id) {
                      {{ copied()!.ok ? 'Link copied.' : 'Not copied: see the address bar.' }}
                    }
                  </span>
                </li>
              }
            </ul>
          }
        }
        <nav class="pager" aria-label="Previous and next">
          @if (previous) {
            <a [routerLink]="previous.path">Previous: {{ previous.title }}</a>
          }
          @if (next) {
            <a class="next" [routerLink]="next.path">Next: {{ next.title }}</a>
          }
        </nav>
      </article>
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 12rem minmax(0, 1fr); gap: 2rem; align-items: start; }
    .list ul { display: flex; flex-direction: column; gap: .15rem; margin: 1rem 0 0; padding: 0; list-style: none; }
    .list a { display: inline-flex; align-items: center; min-height: 2rem; padding: .2rem .7rem; border-radius: var(--r-pill); color: var(--text-muted); font-size: var(--fs-s); text-decoration: none; }
    .list a:hover { background: var(--surface-2); color: var(--text); }
    .list a[aria-current="page"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 600; text-decoration: underline 3px; text-underline-offset: .35em; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr)); gap: var(--gap); padding: 0; list-style: none; }
    .tile { display: flex; flex-direction: column; align-items: flex-start; padding: var(--pad); }
    .tile h3 { margin: 0; font-size: var(--fs); }
    .copy { display: inline-flex; align-items: center; min-height: 2rem; margin-top: auto; font-size: var(--fs-xs); }
    /* Its line is kept while empty: nothing moves when the result appears. */
    .result { min-height: 1.5em; font-size: var(--fs-xs); color: var(--text-muted); }
    .pager { display: flex; flex-wrap: wrap; gap: var(--gap); margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid var(--border); }
    .next { margin-left: auto; }
    @media (width < 960px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 0; }
      .list ul { flex-direction: row; flex-wrap: wrap; margin: 0; }
    }
  `,
})
export class ConceptPage {
  private readonly document = inject(DOCUMENT);
  protected readonly page = inject(ActivatedRoute).snapshot.data['page'] as Page;
  protected readonly path = `/concepts/${this.page.id}`;
  protected readonly pages = PAGES;
  private readonly at = PAGES.findIndex((item) => item.path === this.path);
  protected readonly previous = PAGES[this.at - 1];
  protected readonly next = PAGES[this.at + 1];
  protected readonly marks = MARKS;
  protected readonly copied = signal<{ id: string; ok: boolean } | null>(null);

  /** The link also leads to its address: that is what is left when the clipboard is refused. */
  protected copy(id: string): void {
    // Emptied first, so that a second copy is announced again.
    this.copied.set(null);
    const link = new URL(`${this.path}#${id}`, this.document.baseURI).href;
    // Written within the gesture, as some browsers require; a throw (no clipboard on this origin) is a refusal too.
    new Promise<void>((done) => done(navigator.clipboard.writeText(link)))
      // Told a turn later: the emptied status is drawn first.
      .then(() => true, () => false).then((ok) => setTimeout(() => this.copied.set({ id, ok })));
  }
}
