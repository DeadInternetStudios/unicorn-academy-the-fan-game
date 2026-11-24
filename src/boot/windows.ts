import type { SaveService } from '../persistence/save-service';
import type { ParentPanel } from '../ui/parent/panel';
import type { Ui } from '../ui/ui';
import type { InputGate } from './input';

/** What the screen says when the game went on in another window. */
export const RESTING = 'The game is open in another window, so this one is resting.';

interface Windows {
  ui: Ui;
  saves: SaveService;
  gate: InputGate;
  panel: Pick<ParentPanel, 'isOpen' | 'close'>;
}

/**
 * Two windows of the game must not both keep the world, or each would save over what the other
 * kept. When another window has saved since this one began, this one has stopped writing. The game
 * stops listening to taps and keys, and the screen says so, with one button that begins again from
 * what the other window kept.
 */
export function restWhenElsewhere({ ui, saves, gate, panel }: Windows): void {
  let resting = false;
  saves.subscribe((status) => {
    if (resting || status.state !== 'failed' || status.kind !== 'elsewhere') return;
    resting = true;
    // The controls give the game its taps back when they shut, so they are shut before it is told to stop.
    if (panel.isOpen) panel.close();
    gate.take();
    ui.rest(RESTING, { label: 'Play here', run: () => location.reload() });
  });
}
