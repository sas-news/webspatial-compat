# VirtualKeyboard-VR-Ready

Source of [ErikSom/VirtualKeyboard-VR-Ready](https://github.com/ErikSom/VirtualKeyboard-VR-Ready)
1.0.1 (MIT, see `LICENSE`), copied because the npm package installs its own
build tools with it.

Changes:

- Added: Japanese layouts (`ja`, `kana`), a close key, a board behind the keys, the
  language's name on the space bar, `locateKey`, `getBoardTop`, `getLanguage`, flicking up for
  the variants of a key (`flickUp`), popups that outlast leaving them (`keepPopup`).
- Removed: swipe typing and word suggestions (word lists of 400 KB and more per
  language, none for Japanese), listeners for a canvas inside a page.
- Fixed: presses released in the gap beside a key were lost; the popup of `¶`; a held key left by the pointer no longer keeps its timer.
