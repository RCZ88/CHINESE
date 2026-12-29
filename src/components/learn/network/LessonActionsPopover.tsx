'use client';

/**
 * DEPRECATED shim (v5.5) — LessonActionsPopover was CONVERTED into the
 * right-docked LessonInspector (./LessonInspector.tsx). The popover's full
 * behavior — difficulty override, connections, replay / reset / archive /
 * delete — lives on there, extended with Resume, Complete and the 320px dock.
 *
 * This file only keeps the historical import path alive:
 *   LessonActionAnchor  — anchor coordinates are no longer needed by the
 *                         docked panel (kept for type compatibility with the
 *                         views' onOpenLesson signatures).
 */
export type LessonActionAnchor = { x: number; y: number };

export { LessonInspector } from './LessonInspector';
export type { LessonInspectorProps } from './LessonInspector';
