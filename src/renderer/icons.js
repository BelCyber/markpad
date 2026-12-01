// Minimal stroke icons (24×24 grid, drawn for this app).
const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>',
  chevronDown: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
  chevronUp: '<path d="m6.5 14.5 5.5-5.5 5.5 5.5"/>',
  chevronRight: '<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  heading: '<path d="M6 5v14M16 5v14M6 12h10"/><path d="M19.5 19v-6l-1.5 1"/>',
  bold: '<path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h8M6 19h8M14.5 5l-5 14"/>',
  strike: '<path d="M4 12h16M16.5 7.5C16 6 14.4 5 12.2 5 9.6 5 8 6.3 8 8.2c0 1.2.6 2.1 1.8 2.8M8 16.2c.5 1.7 2.1 2.8 4.3 2.8 2.7 0 4.4-1.4 4.4-3.3 0-.6-.1-1.1-.4-1.6"/>',
  inlineCode: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  ul: '<path d="M10 6h10M10 12h10M10 18h10"/><circle cx="5" cy="6" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="18" r="1.2" fill="currentColor"/>',
  ol: '<path d="M11 6h9M11 12h9M11 18h9M4.5 4.5 6 4v5M4 9h3.5M4 15.2c.3-.7 1-1.2 1.8-1.2.9 0 1.6.6 1.6 1.4 0 1.3-3.4 2.3-3.4 3.6h3.5"/>',
  task: '<rect x="3.5" y="4.5" width="6" height="6" rx="1.5"/><path d="m4.8 15.8 1.6 1.6 2.9-3M13 7.5h7.5M13 16.5h7.5"/>',
  indent: '<path d="M4 6h16M11 10h9M11 14h9M4 18h16M4 9.5 7 12l-3 2.5"/>',
  outdent: '<path d="M4 6h16M11 10h9M11 14h9M4 18h16M7 9.5 4 12l3 2.5"/>',
  quote: '<path d="M5 18.5c2.5-1 4-3 4-6V7H4.5v5.5H9M14 18.5c2.5-1 4-3 4-6V7h-4.5v5.5H18"/>',
  codeBlock: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m10 9.5-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/>',
  hr: '<path d="M3.5 12h17"/><path d="M7 7.5h10M7 16.5h10" opacity=".35"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.3 1.3M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.3-1.3"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-4.6-4.6a1.5 1.5 0 0 0-2.1 0L6 19.4"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10M14.5 9.5v10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  printer: '<path d="M7 9V3.5h10V9M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="13.5" width="10" height="7" rx="1"/>',
  file: '<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/>',
};

export function icon(name, size = 16) {
  return `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}
