// The search box of a list held on this laptop (playlists, themes,
// backgrounds): the names that contain what was typed, ignoring case — the
// same match as the song library's search.

export function matchesName(name: string, query: string): boolean {
  const term = query.trim().toLowerCase();
  return term === '' || name.toLowerCase().includes(term);
}
