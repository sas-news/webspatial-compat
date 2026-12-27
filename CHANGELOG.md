# Changelog

## Unreleased

First public version of the source. Not on npm yet.

- The text cursor stays at the letters that are visible when painting the page takes long.
- A page that calls `window.close()` no longer takes the session with it.
- Inline styles of hidden elements are no longer painted, so their pictures cost nothing.
