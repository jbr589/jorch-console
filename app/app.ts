import { Component, computed, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { TopBar } from './shell/top-bar';

@Component({
  selector: 'jc-root',
  imports: [RouterOutlet, TopBar],
  template: `
    <a class="skip" [href]="skip()">Skip to content</a>
    <jc-top-bar />
    <main>
      <div id="content" tabindex="-1"><router-outlet /></div>
    </main>
  `,
  styles: `
    .skip { position: fixed; top: .5rem; left: .5rem; z-index: 70; padding: .5rem 1rem; border-radius: var(--r-pill); background: var(--surface); font-size: var(--fs-s); transform: translateY(-200%); }
    .skip:focus { transform: none; }
  `,
})
export class App {
  private readonly router = inject(Router);
  /** The current address is written out: with `<base href="/">`, a bare `#content` would lead to the home page. */
  protected readonly skip = computed(() =>
    `${(this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? '/').split('#')[0]}#content`);
}
