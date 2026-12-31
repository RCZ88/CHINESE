/**
 * Scene motion — the handscroll (手卷) navigation grammar.
 *
 * Every route change is an edit in a handscroll: descending deeper into a
 * section UNROLLS further (forward), returning REWINDS (back), and moving
 * between wings simply turns the page (lateral). The direction is derived
 * purely from the pathname pair so it stays testable and framework-free;
 * AppShell keys <main> by pathname and paints the matching one-shot
 * `scene-enter` class (see globals.css §SCENE MOTION).
 */

export type SceneDirection = 'forward' | 'back' | 'lateral' | 'same';

/** Classify a route change by hierarchy depth. Pure — no DOM access. */
export function navDirection(prev: string, next: string): SceneDirection {
  if (prev === next) return 'same';
  // '/learn' → '/learn/l-42' is forward; '/learn/l-42' → '/learn' is back.
  // The '/' + '/' guard keeps the dashboard ('/') a lateral sibling of every
  // wing root rather than the parent of everything.
  if (prev !== '/' && next.startsWith(prev + '/')) return 'forward';
  if (next !== '/' && prev.startsWith(next + '/')) return 'back';
  return 'lateral';
}

/** The data-dir value painted on the scene wrapper (undefined → lateral). */
export function sceneDirAttribute(dir: SceneDirection): 'forward' | 'back' | 'lateral' {
  return dir === 'forward' || dir === 'back' ? dir : 'lateral';
}
