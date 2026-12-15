# Milestone 9: iPad and PWA experience (design)

Date: 2026-12-15. Status: scope approved by the owner (all four parts). Built on `main` after the design refresh (PR #1).

## Goals

ATLAS should feel like an installed iPad app and explain itself when Safari gets in the way, without any new dependency, network call or permission.

## 1. Install guide and blocked-storage help

- **Blocked storage.** When the OPFS probe fails, the existing temporary-vault banner (`temp-banner`, text unchanged) gains a **How to fix** button. It opens a dialog whose first step matches the probe reason:
  - API missing (`getDirectory` / `createWritable`) → update iPadOS / Safari.
  - Running inside a frame (`window.top !== window.self`, e.g. an editor preview) → open the address in its own Safari tab.
  - Otherwise (storage blocked) → leave Private Browsing; turn off Settings → Apps → Safari → Block All Cookies; check Lockdown Mode exclusions.
  It always ends with: reload, then confirm Settings → Advanced shows OPFS Available; and a reminder that each web address has its own vault.
- **Install guide.** Offered only in a browser tab (not standalone) on a touch Apple device, and only when storage works. A quiet sidebar-footer row "Add ATLAS to your Home Screen" opens a dialog with three steps (Share → Add to Home Screen → open from the Home Screen icon) and why: Safari is less likely to clear its data, full screen, works offline. "Don't show again" hides the row for good (`localStorage`, wrapped in try/catch). Settings → This device always has a **How to install** button next to "Launched from Home Screen: No".

## 2. Home Screen polish

- `theme-color` per colour scheme (`#faf9f6` light, `#151513` dark) and matching manifest colours, so the status bar and launch background match the redesign.
- An inline `<style>` in `index.html` paints the page background before the CSS bundle loads, to avoid a white flash at launch (CSP already allows inline styles).
- No rubber-band scrolling on the page; long-press callouts off on app chrome (not on note text); no text selection on buttons and the rail.
- Launch images (`apple-touch-startup-image`) are **not** added: they need one PNG per device size and orientation. The background colour covers the gap.

## 3. Split View and Stage Manager

Check and fix at 320, 375, 507, 678, 694 and 981 px wide, and in portrait (834 × 1194). The compact breakpoint stays at 700 px.

## 4. Keyboard and Pencil

- **File tree keyboard navigation** (WAI-ARIA tree pattern): one tab stop (roving `tabindex`); ↑/↓ move between visible rows; → opens a folder or moves to its first child; ← closes a folder or moves to its parent; Home/End; Enter/Space activates.
- **Alternate shortcuts** for keys Safari may keep for itself in a browser tab: ⌥⌘N new note, ⌥⌘O open by name. The originals stay; Settings lists both.
- **Scribble:** the editor is a plain `textarea`, which Scribble supports natively. No code change; the real-device check stays on the backlog.

## Out of scope

Launch images per device, a native wrapper, iCloud, Pencil-specific editor gestures.

## Testing

Unit tests for the shortcut matcher and the blocked-storage reason classifier; e2e for tree keyboard navigation, the install guide (forced non-standalone) and the How to fix dialog; screenshots at the widths above.
