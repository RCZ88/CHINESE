/**
 * HANZI LAB — settings store (Dexie-backed) + UI store (zustand).
 */
import { create } from 'zustand';
import { db, getSetting, saveSetting } from '../db/db';
import type { AppSettings } from '../domain/types';

type SettingsStore = {
  settings: AppSettings | null;
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<void>;
};

export const useSettings = create<SettingsStore>((set) => ({
  settings: null,
  loaded: false,
  load: async () => {
    const settings = await getSetting();
    set({ settings, loaded: true });
  },
  update: async (patch) => {
    await saveSetting(patch);
    const settings = await getSetting();
    set({ settings });
  },
}));

// ---------------------------------------------------------------------------
// UI store (sidebar collapse, mobile drawers, command palette, tour, AI spec)
// ---------------------------------------------------------------------------
type UiStore = {
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  setSidebar: (v: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPalette: (v: boolean) => void;
  mobileDrawerOpen: boolean;
  setMobileDrawer: (v: boolean) => void;
  tourOpen: boolean;
  setTourOpen: (v: boolean) => void;
  aiSpecOpen: boolean;
  setAiSpec: (v: boolean) => void;
};

export const useUi = create<UiStore>((set) => ({
  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSidebar: (v) => set({ sidebarCollapsed: v }),
  commandPaletteOpen: false,
  setCommandPalette: (v) => set({ commandPaletteOpen: v }),
  mobileDrawerOpen: false,
  setMobileDrawer: (v) => set({ mobileDrawerOpen: v }),
  tourOpen: false,
  setTourOpen: (v) => set({ tourOpen: v }),
  aiSpecOpen: false,
  setAiSpec: (v) => set({ aiSpecOpen: v }),
}));

/** Sync-status state machine shown in the rail footer. */
export type SyncStatus = 'local-only' | 'synced' | 'pending' | 'not-configured' | 'indexing' | 'error';

export function useSyncStatus(): { status: SyncStatus; label: string } {
  const { settings } = useSettings();
  const configured = Boolean(settings?.supabaseUrl && settings?.supabaseAnonKey);
  if (configured) {
    // honest: sync adapter is opt-in and not active in this build
    return { status: 'not-configured', label: 'Supabase sync configured — pending implementation' };
  }
  return { status: 'local-only', label: 'Local IndexedDB' };
}
