// A view that does not exist yet: its name as plain text, never a link nor a tab stop, then the word "soon".
import { Component, input } from '@angular/core';

@Component({
  selector: 'li[jcSoon]',
  template: `{{ name() }}&ngsp;<span class="soon">soon</span>`,
  styles: `
    :host { gap: .35rem; padding-inline: .5rem; color: var(--text-faint); font-size: .875rem; }
    .soon { padding: 0 .4rem; border: 1px dashed var(--text-faint); border-radius: var(--r-pill); color: var(--text-muted); font-size: var(--fs-xs); line-height: 1.35; }
  `,
})
export class Soon {
  readonly name = input.required<string>({ alias: 'jcSoon' });
}
