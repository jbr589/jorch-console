// A text of the registry, on its lines, and how much of it the server has left out. With `by`, who wrote it, the text is in a
// quote, and what is said of the rest is under the quote.
import { Component, input } from '@angular/core';
import { Folded } from './folded';
import { leftOut } from './left-out';
import type { Cut } from './types';

@Component({
  selector: 'jc-cut-text',
  imports: [Folded],
  template: `
    @if (by() && !cut().text) {<p>none</p>} @else {<jc-folded [text]="cut().text" [by]="by()" [folds]="folds()" />}
    @if (cut().left) {
      @let words = leftOut(cut().left);
      <p>{{ words.said }} left out: <code>jorch export</code> gives {{ words.them }}.</p>
    }
  `,
  styles: `:host { display: block; } p { margin: .35rem 0 0; }`,
})
export class CutText {
  readonly cut = input.required<Cut>();
  readonly by = input('');
  readonly folds = input(false);
  protected readonly leftOut = leftOut;
}
