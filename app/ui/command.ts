// A command that the reader is to run, in a block of its own, and the button that copies it, to the letter. A tap on the
// command still selects it, for a reader whose browser refuses the clipboard.
import { Component, ElementRef, computed, input, signal, viewChild } from '@angular/core';

const SHOWN = 3000; // how long "Copied" is said
const PATIENCE = 3000; // without an answer of the browser for so long, the command is not said copied

@Component({
  selector: 'jc-command',
  template: `
    <div>
      <pre><code #code>{{ command() }}</code></pre>
      <!-- A name of its own for a screen reader: the word that is shown, then the command. -->
      @let word = copied() === true ? 'Copied' : 'Copy';
      <button type="button" class="btn" [attr.aria-label]="word + ' ' + command()" (click)="copy()">{{ word }}</button>
    </div>
    <!-- There before the first copy, to be announced then; only a refusal is shown, since the button says the rest. -->
    <span aria-live="polite" [class.sr-only]="copied() !== false">{{
      copied() === null ? '' : copied() ? 'Copied' : 'Not copied: select the command' }}</span>
  `,
  styles: `
    :host { display: block; margin-top: .35rem; }
    div { display: flex; align-items: center; gap: .5rem; }
    pre { flex: 1; min-width: 0; margin: 0; padding: .5rem; border-radius: var(--r-sm); background: var(--surface-2); white-space: pre-wrap; user-select: all; }
    /* As wide with either word: the command does not move. */
    button { flex: none; min-width: 5rem; min-height: 2.75rem; }
    span { display: block; }
  `,
})
export class Command {
  readonly command = input.required<string>();
  private readonly code = viewChild.required<ElementRef<HTMLElement>>('code');
  private readonly outcome = signal<{ command: string; copied: boolean } | null>(null);
  /** Null: nothing to say, also of a command that has changed since it was copied. */
  protected readonly copied = computed(() => (this.outcome()?.command === this.command() ? this.outcome()!.copied : null));
  private timer?: ReturnType<typeof setTimeout>;
  private tries = 0;

  protected async copy(): Promise<void> {
    const command = this.command();
    const turn = ++this.tries;
    const tell = (copied: boolean) => {
      if (turn !== this.tries) return; // the button was pressed again
      clearTimeout(this.timer);
      this.outcome.set({ command, copied });
      if (copied) this.timer = setTimeout(() => this.outcome.set(null), SHOWN);
      else getSelection()!.selectAllChildren(this.code().nativeElement);
    };
    clearTimeout(this.timer);
    // A browser may never answer. An answer that still comes is told.
    this.timer = setTimeout(() => tell(false), PATIENCE);
    try {
      // Without a safe context there is no clipboard at all, which is a refusal too.
      await navigator.clipboard.writeText(command);
      tell(true);
    } catch {
      tell(false);
    }
  }
}
