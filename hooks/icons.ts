/**
 * The pane's icons. An Svg is drawn as a picture, which can't take the theme's
 * text colour, so each uses a mid tone that reads on light and dark alike.
 */
const GREY = '#808080'
const GREEN = '#2e9e5b'

const draw = (color: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

export const ICONS = {
  open: { glyph: '○', svg: draw(GREY, '<circle cx="12" cy="12" r="9"/>') },
  answered: { glyph: '✓', svg: draw(GREEN, '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>') },
  ask: {
    glyph: '?',
    svg: draw(
      GREY,
      '<path d="M20 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3v4l5-4h8a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1z"/><path d="M10 8.6a2.1 2.1 0 1 1 2.9 2c-.6.3-.9.7-.9 1.2M12 14.2v.01"/>',
    ),
  },
  later: { glyph: '◷', svg: draw(GREY, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>') },
  bin: { glyph: '✕', svg: draw(GREY, '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>') },
  edit: { glyph: '✎', svg: draw(GREY, '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/>') },
  back: { glyph: '↩', svg: draw(GREY, '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>') },
} as const

export type IconName = keyof typeof ICONS
