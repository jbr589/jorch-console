// The content of a concept page, as scripts/build-concepts.mjs writes it, and how its paragraphs and lists are drawn.
import { NgTemplateOutlet } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** One of `text`, `code`, `strong`, or a link (`to`, `spans`). */
export interface Span {
  text?: string;
  code?: string;
  strong?: Span[];
  to?: string;
  fragment?: string;
  spans?: Span[];
}
/** A paragraph (`p`) or a flat list (`items`). */
export interface Block {
  p?: Span[];
  items?: Span[][];
  ordered?: boolean;
}
export interface Entry { id: string; name: string; blocks: Block[] }
export interface Section { id: string; title: string; blocks: Block[]; entries: Entry[] }
export interface Page { id: string; title: string; lead: Block[]; sections: Section[] }

@Component({
  selector: 'jc-blocks',
  imports: [NgTemplateOutlet, RouterLink],
  // No space is written between two spans: each one brings its own.
  template: `
    @for (block of blocks(); track $index) {
      @if (block.p) {
        <p><ng-container *ngTemplateOutlet="inline; context: { $implicit: block.p }" /></p>
      } @else if (block.ordered) {
        <ol>@for (item of block.items; track $index) {<li><ng-container *ngTemplateOutlet="inline; context: { $implicit: item }" /></li>}</ol>
      } @else {
        <ul>@for (item of block.items; track $index) {<li><ng-container *ngTemplateOutlet="inline; context: { $implicit: item }" /></li>}</ul>
      }
    }
    <ng-template #inline let-spans>@for (span of spans; track $index) {@if (span.code) {<code>{{ span.code }}</code>} @else if (span.strong) {<strong><ng-container *ngTemplateOutlet="inline; context: { $implicit: span.strong }" /></strong>} @else if (span.to) {<a [routerLink]="span.to" [fragment]="span.fragment"><ng-container *ngTemplateOutlet="inline; context: { $implicit: span.spans }" /></a>} @else {<ng-container>{{ span.text }}</ng-container>}}</ng-template>
  `,
  styles: `:host { display: contents; }`,
})
export class Blocks {
  readonly blocks = input.required<Block[]>();
}
