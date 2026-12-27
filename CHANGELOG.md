# Changelog

## Unreleased

First public version of the source. Not on npm yet.

- The package is now called `webspatial-compat`.
- Links to other sites ask in the scene whether to leave VR and open them. They did nothing before.
- Where a browser has `navigator.xr.offerSession()`, its own interface shows a button to enter as well.
- The text cursor follows the letters as they are painted, also when painting takes long.
- A page that calls `window.close()` no longer takes the session with it.
- Inline styles of hidden elements are no longer painted, so their pictures cost nothing.
