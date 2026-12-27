// How many entries wait for the human, for the bar and the title of the tab: 0 when it is not known now. The feed alone writes it.
import { signal } from '@angular/core';

export const waiting = signal(0);
