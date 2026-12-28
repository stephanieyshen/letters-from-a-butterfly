# Letters from a Butterfly

Private journal with a newsletter-style editor and reading view. Runs in the browser, no server, no account.

## Use
- Open `index.html` in a browser (tested in Chrome).
- Always use the same browser and keep the folder in the same place: entries are stored in that browser's IndexedDB for this file location.

## Features
- Home: published letters, newest first, with subtitle or excerpt, date and a thumbnail of the first image.
- Drafts tab: unpublished letters. "New letter" creates a draft; a draft left completely empty is deleted on leaving the editor.
- About tab: one editable page.
- Editor: title, subtitle, body. Toolbar: text style (normal, three heading sizes), bold, italic, strikethrough, link (also Cmd/Ctrl+K), image, bulleted list, numbered list, quote, code block, divider.
- Images: toolbar button, paste or drag-and-drop. Optional caption. Click an image and press Backspace to remove it.
- Autosave about half a second after each change. Edits to a published letter are live immediately; there is no separate draft copy.
- Reading view: Edit, Move to drafts, Delete.
- Export backup: downloads all entries as one JSON file. Import backup: adds entries from that file; an existing entry is replaced only if the backup's copy is newer.

## Limits
- Entries exist only in the one browser profile. Clearing site data deletes them. Export backup is the only copy elsewhere.
- No sync between devices or browsers.
- Pasted text loses its formatting.
- Images are stored inside the entry. Images wider than 1600px or larger than 800 KB are resized to 1600px JPEG (GIF and SVG are kept as is, so animated GIFs stay animated but can be large).
- No search, tags, comments, subscribers or email.
- Formatting commands rely on the browser's `execCommand`; behaviour outside Chrome is untested.

## Files
- `index.html`, `style.css`, `app.js`: the whole app, no build step or dependencies.
- `fonts/`: Spectral (SIL Open Font License, see `fonts/OFL.txt`).
- `butterfly.svg`: logo.
