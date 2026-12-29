# Changelog

## Unreleased

First public version of the source. Not on npm yet.

- The package is now called `webspatial-compat`.
- Links to other sites ask in the scene whether to leave VR and open them. They did nothing before.
- Where a browser has `navigator.xr.offerSession()`, its own interface shows a button to enter as well.
- The text cursor is painted as part of the text in every kind of text field, also in empty ones, so it cannot be
  beside its letter. It does not blink.
- Pressing a text field puts the cursor where the press began, at the place read from the painted text.
- Images of the page wait for their fonts. The first one with a font could show its text in another one.
- Shaking hands: letting go just beside a small control still counts as pressing it.
- While a slider (`<input type="range">`) is moved it has a plane of its own, so that it follows the hand without
  repainting the page each time. The rest of the page follows a few times a second.
- Entering no longer paints the page twice at the same time, which could leave out what appeared in between.
- The dot of a pointer lies on what it points at, not in front of it.
- A page that calls `window.close()` no longer takes the session with it.
- Inline styles of hidden elements are no longer painted, so their pictures cost nothing.
