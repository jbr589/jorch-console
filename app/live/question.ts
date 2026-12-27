// A question of jorch: its text, its answers and where to answer. In a quote, unless jorch alone has worded it.
import { Component, computed, input } from '@angular/core';
import { Command } from '../ui/command';
import { Folded } from './folded';
import type { Question } from './types';

@Component({
  selector: 'jc-question',
  imports: [Command, Folded],
  template: `
    @let one = of();
    @if (!one.question) {<p>{{ one.free ? 'none: no question was shown' : 'none' }}</p>}
    <jc-folded [text]="one.question || null" [by]="quoted() ? 'As ' + session() + ' asks it:' : ''" [folds]="folds()">
      @if (one.options?.length) {
        <ol>@for (answer of one.options; track $index) {<li class="text">{{ answer.label }}<div class="by">{{ answer.text }}</div></li>}</ol>
      }
    </jc-folded>
    @if (one.options) {<p>Answer in its window:</p><jc-command [command]="'jorch show ' + session()" />}
  `,
  styles: `
    :host { display: block; }
    p, ol { margin: .35rem 0 0; }
    ol { padding-inline-start: 1.5rem; }
    .text { white-space: pre-wrap; }
  `,
})
export class QuestionText {
  readonly of = input.required<{ question: string; free?: true } & Question>();
  readonly session = input.required<string>();
  readonly folds = input(false);
  protected readonly quoted = computed(() => !this.of().byJorch && Boolean(this.of().question || this.of().options?.length));
}
