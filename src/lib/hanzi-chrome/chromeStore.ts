'use client';

/**
 * Selection chrome store — the tiny zustand channel between the global
 * mouseup listener (SelectionChrome) and the two floating surfaces (Hanzi
 * Visualizer popover + Side Dictionary drawer). Zero persistence: the drawer
 * state is ephemeral per selection.
 */
import { create } from 'zustand';

export type PopoverState = {
  text: string;
  /** selection rect (viewport coords) the popover anchors below */
  x: number;
  y: number;
} | null;

type ChromeStore = {
  popover: PopoverState;
  setPopover: (p: PopoverState) => void;
  drawerText: string | null;
  openSideDict: (text: string) => void;
  closeSideDict: () => void;
};

export const useChrome = create<ChromeStore>((set) => ({
  popover: null,
  setPopover: (popover) => set({ popover }),
  drawerText: null,
  openSideDict: (text) => set({ drawerText: text, popover: null }),
  closeSideDict: () => set({ drawerText: null }),
}));
