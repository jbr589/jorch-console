// A text of the registry, on its lines, and how much of it the server has left out.
import { Component, input } from '@angular/core';
import { leftOut } from './left-out';
import type { Cut } from './types';

@Component({
  selector: 'jc-cut-text',
  template: `
    <p class="text">{{ cut().text }}</p>
    @if (cut().left) {
      @let words = leftOut(cut().left);
      <p>{{ words.said }} left out: <code>jorch export</code> gives {{ words.them }}.</p>
    }
  `,
  styles: `:host { display: block; } p { margin: .35rem 0 0; } .text { white-space: pre-wrap; }`,
})
export class CutText {
  readonly cut = input.required<Cut>();
  protected readonly leftOut = leftOut;
}
