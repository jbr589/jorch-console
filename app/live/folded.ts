// A text that a reader may want shorter, in its quote when `by` says who wrote it: with `folds`, one of more than ten lines shows
// ten of them and a button under the quote. The text stays whole in the page. What is projected is under it, in the quote, and
// always shown.
import { Component, ElementRef, afterRenderEffect, input, signal, viewChild } from '@angular/core';

const LINES = 10;

@Component({
  selector: 'jc-folded',
  template: `
    <div [attr.class]="by() ? 'quote' : null">
      @if (by()) {<p class="by">{{ by() }}</p>}
      @if (text() !== null) {<div [attr.class]="folds() && !open() ? 'clip' : 'whole'"><p #body class="text">{{ text() }}</p></div>}
      <ng-content />
    </div>
    @if (long()) {<button type="button" class="btn" [attr.aria-expanded]="open()" (click)="open.set(!open())">{{ open() ? 'Fold' : 'Read all' }}</button>}
  `,
  styles: `
    :host { display: block; }
    p { margin: .35rem 0 0; }
    .clip, .whole { margin-top: .35rem; }
    .clip { max-height: ${LINES}lh; overflow: clip; } /* not a box that scrolls: a search of the browser does not move the text in it */
    .text { margin-top: 0; white-space: pre-wrap; }
    button { min-height: 2.75rem; margin-top: .35rem; }
  `,
})
export class Folded {
  readonly text = input.required<string | null>();
  readonly by = input<string | null>('');
  readonly folds = input(false);
  protected readonly open = signal(false);
  protected readonly long = signal(false);
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');

  constructor() {
    // Its height, not its length, tells whether it is long: it changes with the text and with the width of the window. It is
    // measured in the rendering that puts the text in the page, so that the button is there with it: an observer alone comes a
    // frame later, after the router has put back a reader who comes Back, and each button above would then move their place.
    afterRenderEffect((onCleanup) => {
      this.text(); // a new one is measured at once
      const body = this.body()?.nativeElement;
      if (!this.folds() || !body) return this.long.set(false);
      const measure = () => this.long.set(body.offsetHeight > LINES * parseFloat(getComputedStyle(body).lineHeight) + 1);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(body);
      onCleanup(() => observer.disconnect());
    });
  }
}
