/** Work the idle screen must not cover, such as a voice conversation or a file upload. */
let held = 0;

/** Call the returned function when the work ends. Calling it twice does nothing. */
export function holdIdle() {
  held += 1;
  let released = false;
  return () => {
    if (!released) held -= 1;
    released = true;
  };
}

export const idleHeld = () => held > 0;
