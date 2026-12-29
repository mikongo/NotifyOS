/** Work the idle screen must not cover, such as a voice conversation or a file upload. */
let held = 0;
/** Screens meant to be left up, such as the Sekani command centre. */
let displayed = 0;

function hold(change: (by: number) => void) {
  change(1);
  let released = false;
  return () => {
    if (!released) change(-1);
    released = true;
  };
}

/** Call the returned function when the work ends. Calling it twice does nothing. */
export const holdIdle = () => hold((by) => { held += by; });
export const holdDisplay = () => hold((by) => { displayed += by; });

/** True while someone is using their voice or a file is on its way. The wake word waits for this to end. */
export const workHeld = () => held > 0;
export const idleHeld = () => held + displayed > 0;
