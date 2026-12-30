# Changelog

## 0.2.0 (2026-12-31)

- `useAnimation` and `useEntityAnimation` of `@webspatial/react-sdk/experimental` play during a session.
- Windows opened by a page can be resized by their lower right corner, within the `resizability` they were given. An outline follows the hand, and the page is laid out once, when the corner is let go.
- The scrollbar and the corner of a window form one line and no longer touch.
- New windows take their size from `xr_spatial_scene` in the web app manifest.
- `xrOffsetBack`, `xrClientDepth`, `xrInnerDepth` and `xrOuterDepth` have values during a session.
- `<Model>` can be turned by hand with `stagemode="orbit"`, shows its `poster` until it is loaded, waits with
  `loading="lazy"`, and tries its other sources when one fails.

## 0.1.0 (2026-12-30)

First version on npm.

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
