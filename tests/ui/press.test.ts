import { beforeEach, describe, expect, it } from 'vitest';
import { onPress } from '../../src/ui/learning/reading/press';

/**
 * Every game here draws a new screen the moment the last one is answered, and the new buttons land
 * under the finger that is still on the glass. What must not happen is that the finger which ended
 * the last screen presses the next one: a child who taps "Play again" on the spot where an answer
 * was gets a whole new answer chosen for them, and the maths game asked it with a wrong one. These
 * checks hold the press handling to what a browser actually sends: a pointerdown where the finger
 * lands, and a click at the place it lifts.
 */

type Listener = (event: unknown) => void;

/** The least a control has to be for `onPress`: something that takes a listener. */
function control(): {
  node: HTMLElement;
  down: (patch?: { pointerType?: string; button?: number; isPrimary?: boolean }) => void;
  up: () => void;
  click: (detail: number) => void;
  forget: () => void;
} {
  const listeners = new Map<string, Listener[]>();
  const node = {
    addEventListener: (type: string, run: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), run]),
  } as unknown as HTMLElement;
  const fire = (type: string, event: unknown): void => {
    for (const run of listeners.get(type) ?? []) run(event);
  };
  return {
    node,
    down: (patch = {}) => fire('pointerdown', { pointerType: 'touch', button: 0, isPrimary: true, ...patch }),
    up: () => fire('pointerup', {}),
    click: (detail: number) => fire('click', { detail }),
    forget: () => listeners.clear(),
  };
}

describe('a press on a control', () => {
  let now = 0;
  beforeEach(() => {
    now = 1000;
    // The press handling reads the clock the browser keeps, which a test holds still.
    Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  });

  it('is heard as the finger lands, and its click is not heard again', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    target.down();
    expect(heard).toBe(1);
    now += 40;
    target.up();
    target.click(1);
    expect(heard, 'the click of the same press').toBe(1);
  });

  it('turns away the click of a press that ended somewhere else, so a screen drawn under a lifting finger is not pressed', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    // The finger lifts where the answer was, and the button that has just been drawn there takes
    // the click, without ever having had a pointerdown of its own.
    target.click(1);
    expect(heard, 'a level does not start itself').toBe(0);
    // And the next real press is heard.
    target.down();
    expect(heard).toBe(1);
  });

  it('turns away a click after a press on a control that is gone, however long ago it was', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    target.down();
    now += 5000;
    target.up();
    target.click(1);
    expect(heard, 'the same press, and already heard, whenever it lifts').toBe(1);
  });

  it('is heard from a key or a screen reader, which presses without a finger', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    target.click(0);
    expect(heard).toBe(1);
  });

  it('is heard again for a second press, which is a new tap on the same control', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    target.down();
    target.up();
    target.click(1);
    now += 50;
    target.down();
    expect(heard).toBe(2);
    target.up();
    target.click(1);
    expect(heard).toBe(2);
  });

  it('is heard for a second finger only where the control says so', () => {
    const one = control();
    let heard = 0;
    onPress(one.node, () => (heard += 1));
    one.down({ isPrimary: false });
    expect(heard, 'a palm or a second hand').toBe(0);
    const both = control();
    onPress(both.node, () => (heard += 1), { everyFinger: true });
    both.down({ isPrimary: false });
    expect(heard, 'a card tapped as fast as a child can tap').toBe(1);
  });

  it('is not heard for the far button of a mouse', () => {
    const target = control();
    let heard = 0;
    onPress(target.node, () => (heard += 1));
    target.down({ pointerType: 'mouse', button: 2 });
    expect(heard).toBe(0);
    target.down({ pointerType: 'mouse', button: 0 });
    expect(heard).toBe(1);
  });
});
