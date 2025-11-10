Build a Chrome extension that reads page content through word highlighting.

## SCOPE
- Extract main readable content from current page
- Playback controls with play/pause UI, floating button, and spacebar toggle
- Configurable words-per-minute reading speed
- Highlighting to underline current spoken word
- Continuous progression through content while playing

## IMPLEMENTATION
[x] Define extension manifest, popup, and content script structure
[x] Implement content extraction to isolate main readable text
[x] Build popup UI with play/pause button and WPM input
[x] Implement messaging between popup and content scripts for control state
[x] Develop reader logic to iterate words and manage timing based on WPM
[x] Apply underline styling to active word and ensure cleanup on stop
[x] Bind keyboard shortcut for spacebar toggle and handle focus edge cases
[x] Add storage for user WPM preference and default handling
[x] Add inline highlighting mode for words within original content
[x] Provide floating play/pause control on page content
[x] Allow selecting a word to jump the active reader position
[x] Apply longer pauses at sentence boundaries
[] Test extension on sample pages and adjust for edge cases
