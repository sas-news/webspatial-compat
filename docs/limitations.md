# Limitations

## Not shown

- Pages of another origin, as links or in an `<iframe>`
- Images, fonts, style sheets and videos without CORS permission
- Closed shadow DOM, and the browser's own popups for `<select>` and dates
- TGA textures inside USDZ files; those parts are plain grey or metal
- `backdrop-filter` across planes. `--xr-background-material` is a translucent colour without blur
- Correct order where tilted translucent planes cross each other

## Different from the official Runtime

- Planes and 3D are cut at the window edges a page scrolls past. The official Runtime lets them float on outside.
- Windows that a page opens can be resized by their lower right corner, and so can pages opened again as their spatial version. The page of the browser tab itself keeps the size of the tab; gripping it with both hands only scales it.
- Events have `isTrusted: false`. Fullscreen, the clipboard and file pickers may refuse them.
- `<select>` steps through its options.
- Text fields receive focus, key and input events but not the real focus. Rich text editors may not work.
- Text cannot be selected or copied, and there is no context menu.
- Long text in a `<textarea>` does not scroll by itself.
- Dragging does not scroll from sliders, text fields, or elements whose `touch-action` forbids it.
- Only the page itself has a scrollbar in space, not scrolling areas within it.
- Back and forward need the browser's Navigation API. Without it, only links opened in the session can be gone back from.
- Pages of other sites cannot be shown in space. Their links ask whether to leave VR and open them in the browser.
- After following a link in the session, the browser goes to that page when the session ends.

## Performance

Every change of the page is painted as an image. On a desktop computer that took 3 to 17 ms for a small site and 110 to 150 ms for one with 35 planes; a Quest 2 is slower. The view keeps following the head meanwhile, but busy pages can drop frames. Moving a plane needs no painting.

- CSS animations and videos are less smooth than in the page.
- Pages with `fixed` or `sticky` parts are painted again whenever they scroll.
- The resolution follows the frame rate. Where a browser cannot change it during a session, the next session uses the new value.
- Headsets that can show the room use an AR session even while the virtual surroundings are visible. `modes: ['vr']` avoids that cost.

## Sites with a separate spatial version

Some sites ask while loading whether they run in WebSpatial, and show a different page if so. Entering the session opens their URL again as the spatial version. State that is not in the URL is not carried over; the original page stays behind and returns afterwards. `spatial.page: 'live'` keeps the current page instead.

Sites that look for `WebSpatial` in the user agent themselves stay flat.

## What a site must allow

- `data:` in the `img-src` of its CSP
- Showing itself in an iframe of the same origin, for more than one window. `X-Frame-Options: DENY` prevents it.

## Text input on Quest

The keyboard drawn in the scene has Latin letters, digits, symbols and kana, and by browser language also French, Spanish and Russian. There is no prediction and no kanji conversion. The headset's own keyboard is used only where the page keeps its focus: on the Quest 2 that was tested, it delivered deletions but no text, in Meta's own sample too.
