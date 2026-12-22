// Schlanke Linien-Symbole (24×24, Strichstärke 1,75). Farbe kommt per CSS (currentColor).

const PATHS = {
  // Eisfläche von oben: Bande, Mittellinie, Bully-Kreis
  drills: '<rect x="2.5" y="6" width="19" height="12" rx="5"/><line x1="12" y1="6" x2="12" y2="18"/><circle cx="12" cy="12" r="2.25"/>',
  // Klemmbrett mit Zeilen
  plans: '<path d="M9 4H7.5A2.5 2.5 0 0 0 5 6.5v12A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5v-12A2.5 2.5 0 0 0 16.5 4H15"/>'
       + '<rect x="9" y="2.75" width="6" height="2.75" rx="1"/><line x1="8.5" y1="11" x2="15.5" y2="11"/><line x1="8.5" y1="15" x2="13.5" y2="15"/>',
  tag: '<path d="M3.5 12.1V4.75A1.25 1.25 0 0 1 4.75 3.5h7.35a1.5 1.5 0 0 1 1.06.44l7.4 7.4a1.5 1.5 0 0 1 0 2.12l-7.35 7.35'
     + 'a1.5 1.5 0 0 1-2.12 0l-7.4-7.4a1.5 1.5 0 0 1-.44-1.06z"/><circle cx="8" cy="8" r="1.5"/>',
  team: '<circle cx="9" cy="8.5" r="3.25"/><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5"/>'
      + '<path d="M15.5 5.6a3.25 3.25 0 0 1 0 5.8"/><path d="M17.5 14.8c1.8.6 3 2.2 3.5 4.7"/>',
  settings: '<path d="M4 7h3"/><path d="M11.5 7H20"/><circle cx="9.25" cy="7" r="2.25"/>'
          + '<path d="M4 17h8.5"/><path d="M17 17h3"/><circle cx="14.75" cy="17" r="2.25"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><line x1="16" y1="16" x2="20.5" y2="20.5"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  import: '<path d="M12 4v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 15.5v2A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-2"/>',
  share: '<path d="M12 3.5v11"/><path d="M8 7.5l4-4 4 4"/><path d="M8.5 10.5H7A2.5 2.5 0 0 0 4.5 13v5A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5v-5A2.5 2.5 0 0 0 17 10.5h-1.5"/>',
  // Großes T (Textfeld)
  text: '<path d="M5 7V4.5h14V7"/><line x1="12" y1="4.5" x2="12" y2="19.5"/><line x1="9" y1="19.5" x2="15" y2="19.5"/>',
  pencil: '<path d="M15.5 4.5l4 4L9 19l-5 1 1-5z"/><line x1="13" y1="7" x2="17" y2="11"/>',
  license: '<rect x="4" y="10.5" width="16" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><line x1="12" y1="14.5" x2="12" y2="16.5"/>',
  cursor: '<path d="M6 3.5 18.5 12l-5.9 1.2L9.6 19z"/>',
  undo: '<path d="M4.5 9.5h10a5 5 0 0 1 0 10H11"/><path d="M8.5 5.5l-4 4 4 4"/>',
  redo: '<path d="M19.5 9.5h-10a5 5 0 0 0 0 10H13"/><path d="M15.5 5.5l4 4-4 4"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2"/>'
       + '<path d="M6.5 7l.8 11.6a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><line x1="14.5" y1="4.5" x2="14.5" y2="19.5"/>',
  'chevron-left': '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  'chevron-down': '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
  grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 9.17h17M3.5 14.83h17M9.17 3.5v17M14.83 3.5v17"/>',
  print: '<path d="M7 8.5v-5h10v5"/><path d="M7 16.5H5.5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H17"/><path d="M7 13.5h10v7H7z"/>',
  pdf: '<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/><path d="M9 12.5h6M9 16h4"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/>'
      + '<path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  more: '<circle cx="6" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="18" cy="12" r="1.1"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  filter: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>',
  grip: '<circle cx="9" cy="6.5" r="1.1"/><circle cx="15" cy="6.5" r="1.1"/><circle cx="9" cy="12" r="1.1"/>'
      + '<circle cx="15" cy="12" r="1.1"/><circle cx="9" cy="17.5" r="1.1"/><circle cx="15" cy="17.5" r="1.1"/>',
  minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
  alert: '<path d="M12 4.5 21 19.5H3z"/><line x1="12" y1="10" x2="12" y2="14"/><line x1="12" y1="16.8" x2="12" y2="17"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  goalie: '<rect x="4" y="6.5" width="16" height="11" rx="2"/><path d="M4 10.5h16M8 6.5v11M16 6.5v11"/>',
  merge: '<path d="M6 4.5v4a4 4 0 0 0 4 4h8"/><path d="M6 19.5v-4a4 4 0 0 1 4-4"/><path d="M15 9l3.5 3.5L15 16"/>',
};

export function icon(name, size = 20) {
  const body = PATHS[name];
  if (!body) throw new Error(`Unbekanntes Symbol: ${name}`);
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"`
       + ` stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
