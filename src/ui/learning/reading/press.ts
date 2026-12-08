/**
 * A click this soon after a touch on the same control is the same press, which has already been
 * heard.
 */
const SAME_PRESS_MS = 700;

/**
 * Calls `run` the moment a finger lands on `button`, and not when it lifts, so a tile rings as it
 * is touched. A key, or a screen reader that activates the button, only makes a click, and that is
 * heard too. The click that follows a touch is the same press and is not heard twice.
 *
 * A finger that lands while another is already down is a second hand on the screen, or a palm, and
 * does not press a control unless the control says `everyFinger`. A card that is tapped as fast as
 * a child can tap, with both thumbs, says it, because the click of a second finger never comes.
 *
 * A click that no press on this control began is not this control's press, and is thrown away. A
 * screen that puts a new button where the finger already is, which every game here does when a level
 * ends or the menu comes back, would otherwise be pressed by the finger that was lifting from the
 * last one: the browser hit-tests the click at the place the touch ended, so the button that has
 * only just arrived there takes it, and the next level starts itself with whatever answer was under
 * the finger. A click from a key or a screen reader has no press of its own either, and is heard:
 * the browser gives it no count.
 */
export function onPress(button: HTMLElement, run: () => void, { everyFinger = false } = {}): void {
  /** Whether a finger is down on this control, and has already been heard. */
  let pressing = false;
  let pressedAt = 0;
  button.addEventListener('pointerdown', (event) => {
    if ((event.pointerType === 'mouse' && event.button !== 0) || !(event.isPrimary || everyFinger)) return;
    pressing = true;
    pressedAt = performance.now();
    run();
  });
  button.addEventListener('pointerup', () => {
    pressing = false;
  });
  button.addEventListener('pointercancel', () => {
    pressing = false;
  });
  button.addEventListener('click', (event) => {
    // A key or a screen reader: there was no press to hear, so this is the press.
    if (event.detail === 0) {
      run();
      return;
    }
    // The end of a press that began here, and was heard as it began.
    if (pressing || performance.now() - pressedAt < SAME_PRESS_MS) {
      pressing = false;
      return;
    }
    // The end of a press that began somewhere else, before this control was here. Nothing to hear.
  });
}
