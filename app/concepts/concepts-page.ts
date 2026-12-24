// `/`: the introduction of the concept pages, whose text lists them in reading order.
import { Component } from '@angular/core';
import { Blocks } from './blocks';
import { INTRO } from './content.generated';

@Component({
  selector: 'jc-concepts-page',
  imports: [Blocks],
  template: `
    <article class="prose">
      <h1>{{ page.title }}</h1>
      <jc-blocks [blocks]="page.lead" />
      @for (section of page.sections; track section.id) {
        <h2 [id]="section.id">{{ section.title }}</h2>
        <jc-blocks [blocks]="section.blocks" />
      }
    </article>
  `,
})
export class ConceptsPage {
  protected readonly page = INTRO;
}
