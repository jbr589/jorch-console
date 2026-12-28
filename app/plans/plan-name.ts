// The name of a plan, as a link to its row on Plans when the page can tell which row it is.
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Feed } from '../live/feed';
import { rowKey, rowOf } from './rows';

@Component({
  selector: 'jc-plan-name',
  imports: [RouterLink],
  template: `@if (row(); as row) {<a class="touch" routerLink="/plans" [fragment]="row">{{ name() }}</a>} @else {{{ name() }}}`,
})
export class PlanName {
  readonly name = input.required<string>();
  readonly address = input.required<string>();
  private readonly feed = inject(Feed);
  protected readonly row = computed(() => {
    const row = rowOf(this.feed.message()?.overview?.plans ?? [], this.name(), this.address());
    return row && rowKey(row);
  });
}
