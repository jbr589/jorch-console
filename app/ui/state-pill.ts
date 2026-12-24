// A state as a glyph, a word and a tone (styles.css): never the tone alone.
import { Component, input } from '@angular/core';

export type Tone =
  | 'working' | 'awaiting-ci' | 'blocked' | 'awaiting-close' | 'done' | 'failed' | 'idle' | 'stopped' | 'closed' | 'unknown';

@Component({
  selector: 'span[jcStatePill]',
  host: { 'data-state-pill': '', '[attr.data-tone]': 'tone()' },
  template: `<span data-glyph aria-hidden="true">{{ glyph() }}</span>{{ word() }}`,
})
export class StatePill {
  readonly tone = input.required<Tone>();
  readonly glyph = input.required<string>();
  readonly word = input.required<string>();
}
