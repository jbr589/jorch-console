// The theme setting. The short script of index.html applies the stored choice before the first paint, and is the only
// place that checks it against the table: what the root element carries here is already a valid theme.
import { DOCUMENT } from '@angular/common';
import { Component, inject, signal } from '@angular/core';

const CHOICES = [{ id: 'dark', word: 'Dark' }, { id: 'light', word: 'Light' }] as const;
type Theme = (typeof CHOICES)[number]['id'];

@Component({
  selector: 'jc-theme-control',
  host: { role: 'group', 'aria-label': 'Theme' },
  template: `
    <span aria-hidden="true">Theme</span>
    <span class="segments">
      @for (choice of choices; track choice.id) {
        <button class="btn" type="button" [attr.aria-pressed]="theme() === choice.id" (click)="choose(choice.id)">{{ choice.word }}</button>
      }
    </span>
  `,
  styles: `:host { display: inline-flex; align-items: center; gap: .5rem; color: var(--text-muted); font-size: var(--fs-xs); }`,
})
export class ThemeControl {
  private readonly root = inject(DOCUMENT).documentElement;
  protected readonly choices = CHOICES;
  protected readonly theme = signal<Theme>(this.root.getAttribute('data-theme') === 'light' ? 'light' : 'dark');

  protected choose(theme: Theme): void {
    this.theme.set(theme);
    this.root.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('jc.theme', theme);
    } catch {
      // The browser refuses storage: the choice lasts as long as the page.
    }
  }
}
