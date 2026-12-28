(() => {
'use strict';

const NAME = 'Letters from a Butterfly';
const app = document.getElementById('app');
const imageInput = document.getElementById('image-input');
const importInput = document.getElementById('import-input');

/* ---------- storage: post details in "posts", body HTML in "bodies" ---------- */

let dbPromise;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('letters-from-a-butterfly', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('posts', { keyPath: 'id' });
        req.result.createObjectStore('bodies', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['posts', 'bodies'], mode);
    const out = fn(t.objectStore('posts'), t.objectStore('bodies'));
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

const store = {
  async list() {
    return (await run('readonly', posts => posts.getAll())).result;
  },
  async get(id) {
    const [meta, body] = await run('readonly', (posts, bodies) => [posts.get(id), bodies.get(id)]);
    return meta.result ? { ...meta.result, html: body.result ? body.result.html : '' } : null;
  },
  save(post) {
    const { html, ...meta } = post;
    return run('readwrite', (posts, bodies) => {
      posts.put(meta);
      bodies.put({ id: post.id, html: html || '' });
    });
  },
  del(id) {
    return run('readwrite', (posts, bodies) => {
      posts.delete(id);
      bodies.delete(id);
    });
  },
  async listFull() {
    const [metas, bodies] = await run('readonly', (p, b) => [p.getAll(), b.getAll()]);
    const html = new Map(bodies.result.map(b => [b.id, b.html]));
    return metas.result.map(m => ({ ...m, html: html.get(m.id) || '' }));
  },
};

/* ---------- helpers ---------- */

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = ts => new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const blankPost = (id, status) => {
  const now = Date.now();
  return { id, status, title: '', subtitle: '', html: '', excerpt: '', cover: '', createdAt: now, updatedAt: now, publishedAt: 0 };
};

const KEEP = new Set(['P', 'BR', 'H2', 'H3', 'H4', 'B', 'STRONG', 'I', 'EM', 'S', 'STRIKE', 'DEL', 'U', 'A', 'UL', 'OL', 'LI',
  'BLOCKQUOTE', 'PRE', 'CODE', 'HR', 'FIGURE', 'FIGCAPTION', 'IMG', 'DIV', 'SPAN']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'BASE', 'SVG', 'MATH', 'FORM', 'INPUT',
  'BUTTON', 'TEXTAREA', 'SELECT', 'VIDEO', 'AUDIO', 'TEMPLATE', 'NOSCRIPT']);

// Keeps only the tags and attributes the editor produces.
function sanitize(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const walk = node => {
    for (const el of [...node.children]) {
      const tag = el.tagName.toUpperCase();
      if (DROP.has(tag)) { el.remove(); continue; }
      walk(el);
      if (!KEEP.has(tag)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) {
        const ok = (tag === 'A' && a.name === 'href' && /^(https?:|mailto:)/i.test(a.value)) ||
          (tag === 'IMG' && a.name === 'alt') ||
          (tag === 'IMG' && a.name === 'src' && /^(data:image\/|https?:)/i.test(a.value));
        if (!ok) el.removeAttribute(a.name);
      }
      if (tag === 'IMG' && !el.hasAttribute('src')) el.remove();
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

const loadImage = src => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});

function scaled(img, maxWidth, quality) {
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

// Images are stored inside the post as data URLs; large ones are shrunk to 1600px wide.
async function fileToDataURL(file) {
  const raw = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return raw;
  const img = await loadImage(raw);
  if (img.naturalWidth <= 1600 && file.size <= 800 * 1024) return raw;
  return scaled(img, 1600, 0.88);
}

async function thumbnail(src) {
  try { return scaled(await loadImage(src), 400, 0.8); } catch (e) { return ''; }
}

/* ---------- routing ---------- */

let leave = null; // cleanup for the view being left
let seq = 0;

async function route() {
  const my = ++seq;
  const live = () => my === seq;
  if (leave) { const fn = leave; leave = null; await fn(); }
  if (!live()) return;
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (name === 'new') {
      const post = blankPost(uid(), 'draft');
      await store.save(post);
      if (live()) location.replace('#/edit/' + post.id);
      return;
    }
    if (name === 'edit' && id) await renderEditor(id, live);
    else if (name === 'p' && id) await renderPost(id, live);
    else if (name === 'about') await renderPost('about', live);
    else await renderHome(name === 'drafts' ? 'drafts' : 'letters', live);
  } catch (err) {
    console.error(err);
    if (live()) app.innerHTML = `<div class="column empty-state"><p>Could not open the journal's storage in this browser.</p></div>`;
  }
  if (live()) window.scrollTo(0, 0);
}

function masthead(active) {
  const tab = (key, href, label) => `<a href="${href}"${key === active ? ' class="active"' : ''}>${label}</a>`;
  return `
    <div class="bar-row"><span class="spacer"></span><a class="btn primary" href="#/new">New letter</a></div>
    <header class="masthead">
      <img src="butterfly.svg" alt="">
      <h1>${NAME}</h1>
      <nav class="tabs">${tab('letters', '#/', 'Letters')}${tab('drafts', '#/drafts', 'Drafts')}${tab('about', '#/about', 'About')}</nav>
    </header>`;
}

/* ---------- home ---------- */

async function renderHome(tab, live) {
  const drafts = tab === 'drafts';
  const key = drafts ? 'updatedAt' : 'publishedAt';
  const posts = (await store.list())
    .filter(p => p.status === (drafts ? 'draft' : 'published'))
    .sort((a, b) => b[key] - a[key]);
  if (!live()) return;
  document.title = NAME;

  const items = posts.map(p => `
    <a class="item" href="#/${drafts ? 'edit' : 'p'}/${esc(p.id)}">
      <div class="item-text">
        <h2>${esc(p.title || 'Untitled')}</h2>
        ${p.subtitle || p.excerpt ? `<p class="sub">${esc(p.subtitle || p.excerpt)}</p>` : ''}
        <div class="meta">${drafts ? 'Last edited ' + fmtDate(p.updatedAt) : fmtDate(p.publishedAt)}</div>
      </div>
      ${p.cover ? `<img class="thumb" src="${esc(p.cover)}" alt="">` : ''}
    </a>`).join('');

  const empty = drafts
    ? `<div class="empty-state"><p>No drafts.</p></div>`
    : `<div class="empty-state"><p>No letters yet.</p><a class="btn" href="#/new">Write the first one</a></div>`;

  app.innerHTML = `
    ${masthead(tab)}
    <main class="column list">${items || empty}</main>
    <footer class="foot">
      <button class="linkish" data-act="export">Export backup</button>
      <button class="linkish" data-act="import">Import backup</button>
    </footer>`;
  app.querySelector('[data-act="export"]').onclick = exportBackup;
  app.querySelector('[data-act="import"]').onclick = () => importInput.click();
}

/* ---------- reading view ---------- */

function fillBody(el, html) {
  el.innerHTML = sanitize(html);
  for (const a of el.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
}

async function renderPost(id, live) {
  const post = await store.get(id);
  if (!live()) return;
  const about = id === 'about';

  if (!post && !about) {
    document.title = NAME;
    app.innerHTML = `${masthead('')}<div class="column empty-state"><p>This letter does not exist.</p></div>`;
    return;
  }

  if (about) {
    document.title = 'About · ' + NAME;
    app.innerHTML = `
      ${masthead('about')}
      <article class="column post">
        ${post && post.title ? `<h1 class="post-title">${esc(post.title)}</h1>` : ''}
        ${post && post.subtitle ? `<p class="post-subtitle">${esc(post.subtitle)}</p>` : ''}
        <div class="body" style="margin-top:24px"></div>
        <p><a class="btn" href="#/edit/about">Edit</a></p>
      </article>`;
    if (post && post.html) fillBody(app.querySelector('.body'), post.html);
    else app.querySelector('.body').innerHTML = '<p style="color:var(--muted)">Nothing here yet.</p>';
    return;
  }

  if (post.status === 'draft') { location.replace('#/edit/' + id); return; }

  document.title = (post.title || 'Untitled') + ' · ' + NAME;
  app.innerHTML = `
    <div class="bar"><div class="bar-row">
      <a class="brand" href="#/"><img src="butterfly.svg" alt=""><span>${NAME}</span></a>
      <span class="spacer"></span>
      <a class="btn" href="#/edit/${esc(id)}">Edit</a>
      <button class="btn" data-act="unpublish">Move to drafts</button>
      <button class="btn danger" data-act="delete">Delete</button>
    </div></div>
    <article class="column post">
      <h1 class="post-title">${esc(post.title || 'Untitled')}</h1>
      ${post.subtitle ? `<p class="post-subtitle">${esc(post.subtitle)}</p>` : ''}
      <div class="byline">${fmtDate(post.publishedAt)}</div>
      <div class="body"></div>
    </article>`;
  fillBody(app.querySelector('.body'), post.html);

  app.querySelector('[data-act="unpublish"]').onclick = async () => {
    post.status = 'draft';
    await store.save(post);
    location.hash = '#/drafts';
  };
  app.querySelector('[data-act="delete"]').onclick = async () => {
    if (!confirm('Delete this letter? This cannot be undone.')) return;
    await store.del(id);
    location.hash = '#/';
  };
}

/* ---------- editor ---------- */

const ICON = {
  link: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.500" cy="10" r="1.500"/><path d="M21 16l-5-5-8 8"/>',
  ul: '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.500" cy="7" r=".8"/><circle cx="4.500" cy="12" r=".8"/><circle cx="4.500" cy="17" r=".8"/>',
  ol: '<path d="M10 7h10M10 12h10M10 17h10"/><path d="M4 5.500l1.200-.7v4M3.800 14.200c.3-.9 2.200-.9 2.200.2 0 .9-1.600 1.300-2.200 2.600h2.300"/>',
  quote: '<path d="M5 6v12M10 8h9M10 12h9M10 16h6"/>',
  code: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  hr: '<path d="M4 12h16"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

async function renderEditor(id, live) {
  let post = await store.get(id);
  if (!live()) return;
  if (!post && id === 'about') post = blankPost('about', 'page');
  if (!post) {
    app.innerHTML = `${masthead('')}<div class="column empty-state"><p>This letter does not exist.</p></div>`;
    return;
  }
  const page = post.status === 'page';
  const backHref = page ? '#/about' : post.status === 'published' ? '#/p/' + id : '#/drafts';
  document.title = (post.title || 'Untitled') + ' · ' + NAME;

  app.innerHTML = `
    <div class="bar">
      <div class="bar-row">
        <a class="back" href="${esc(backHref)}">← Back</a>
        <span class="save-state">Saved</span>
        <span class="spacer"></span>
        ${page ? '' : '<button class="btn danger" data-act="delete">Delete</button>'}
        <button class="btn primary" data-act="publish">${post.status === 'draft' ? 'Publish' : 'Done'}</button>
      </div>
      <div class="toolbar">
        <select title="Text style" data-style>
          <option value="p">Normal text</option>
          <option value="h2">Heading 1</option>
          <option value="h3">Heading 2</option>
          <option value="h4">Heading 3</option>
        </select>
        <button type="button" title="Bold" data-cmd="bold" data-state="bold"><b>B</b></button>
        <button type="button" title="Italic" data-cmd="italic" data-state="italic"><i>I</i></button>
        <button type="button" title="Strikethrough" data-cmd="strikeThrough" data-state="strikeThrough"><s>S</s></button>
        <span class="sep"></span>
        <button type="button" title="Link" data-cmd="link">${icon('link')}</button>
        <button type="button" title="Image" data-cmd="image">${icon('image')}</button>
        <span class="sep"></span>
        <button type="button" title="Bulleted list" data-cmd="insertUnorderedList" data-state="insertUnorderedList">${icon('ul')}</button>
        <button type="button" title="Numbered list" data-cmd="insertOrderedList" data-state="insertOrderedList">${icon('ol')}</button>
        <button type="button" title="Quote" data-cmd="quote">${icon('quote')}</button>
        <button type="button" title="Code block" data-cmd="code">${icon('code')}</button>
        <button type="button" title="Divider" data-cmd="hr">${icon('hr')}</button>
        <div class="link-pop" hidden>
          <input type="text" placeholder="https://…" aria-label="Link address">
          <button type="button" class="btn small primary" data-link="apply">Apply</button>
          <button type="button" class="btn small" data-link="remove">Remove</button>
        </div>
      </div>
    </div>
    <main class="column editor">
      <textarea class="title-input" rows="1" placeholder="Title"></textarea>
      <textarea class="subtitle-input" rows="1" placeholder="Add a subtitle…"></textarea>
      <div class="body" contenteditable="true" data-placeholder="Start writing…"></div>
    </main>`;

  const $ = s => app.querySelector(s);
  const titleEl = $('.title-input');
  const subtitleEl = $('.subtitle-input');
  const bodyEl = $('.editor .body');
  const toolbar = $('.toolbar');
  const styleSel = $('[data-style]');
  const stateEl = $('.save-state');
  const linkPop = $('.link-pop');
  const linkInput = linkPop.querySelector('input');

  titleEl.value = post.title;
  subtitleEl.value = post.subtitle;
  bodyEl.innerHTML = sanitize(post.html);
  for (const fig of bodyEl.querySelectorAll('figure')) dressFigure(fig);
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* older browsers */ }

  /* --- saving --- */
  let timer = null, dirty = false, gone = false, chain = Promise.resolve();
  let coverSrc = firstImageSrc();

  function firstImageSrc() {
    const img = bodyEl.querySelector('img');
    return img ? img.getAttribute('src') : '';
  }
  function isEmpty() {
    return !titleEl.value.trim() && !subtitleEl.value.trim() && !bodyEl.textContent.trim() && !bodyEl.querySelector('img, hr');
  }
  function schedule() {
    dirty = true;
    stateEl.textContent = 'Saving…';
    clearTimeout(timer);
    timer = setTimeout(save, 600);
  }
  function save() {
    clearTimeout(timer);
    if (!dirty || gone) return chain;
    dirty = false;
    post.title = titleEl.value.trim();
    post.subtitle = subtitleEl.value.trim();
    post.html = sanitize(bodyEl.innerHTML);
    post.excerpt = bodyEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 200);
    post.updatedAt = Date.now();
    const src = firstImageSrc();
    chain = chain.then(async () => {
      if (src !== coverSrc) { coverSrc = src; post.cover = src ? await thumbnail(src) : ''; }
      if (gone) return;
      await store.save(post);
      if (!dirty) stateEl.textContent = 'Saved';
    }).catch(err => {
      console.error(err);
      stateEl.textContent = 'Could not save';
    });
    return chain;
  }

  /* --- selection --- */
  let saved = null;
  const sel = () => window.getSelection();
  function topBlock(node, offset) {
    if (node === bodyEl) return bodyEl.childNodes[Math.min(offset || 0, bodyEl.childNodes.length - 1)] || null;
    while (node && node.parentNode !== bodyEl) node = node.parentNode;
    return node;
  }
  function anchorEl() {
    const n = saved ? saved.startContainer : null;
    return n ? (n.nodeType === 1 ? n : n.parentElement) : null;
  }
  function restore() {
    bodyEl.focus();
    if (saved) { sel().removeAllRanges(); sel().addRange(saved); }
  }
  function placeCaret(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    sel().removeAllRanges();
    sel().addRange(r);
    saved = r.cloneRange();
  }
  function newParagraph() {
    const p = document.createElement('p');
    p.appendChild(document.createElement('br'));
    return p;
  }
  const isBlank = el => el.nodeType === 1 && !el.textContent.trim() && !el.querySelector('img');

  function normalize() {
    // Chrome nests a new list inside its paragraph; lift it out and keep the caret where it was.
    const nested = bodyEl.querySelector('p > ul, p > ol');
    if (nested) {
      const s = sel();
      const r = s.rangeCount ? s.getRangeAt(0) : null;
      const keep = r && [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
      for (const list of bodyEl.querySelectorAll('p > ul, p > ol')) {
        const p = list.parentNode;
        if (p.isConnected) p.replaceWith(...p.childNodes);
      }
      if (keep && bodyEl.contains(keep[0]) && bodyEl.contains(keep[2])) {
        const r2 = document.createRange();
        r2.setStart(keep[0], keep[1]);
        r2.setEnd(keep[2], keep[3]);
        s.removeAllRanges();
        s.addRange(r2);
        saved = r2.cloneRange();
      }
    }
    if (!bodyEl.firstChild) bodyEl.appendChild(newParagraph());
    const last = bodyEl.lastElementChild;
    if (!last || last.tagName !== 'P') bodyEl.appendChild(newParagraph());
    bodyEl.classList.toggle('empty', !bodyEl.textContent.trim() && !bodyEl.querySelector('img, hr, li, blockquote, pre, h2, h3, h4'));
  }
  function updateToolbar() {
    for (const b of toolbar.querySelectorAll('[data-state]')) {
      let on = false;
      try { on = document.queryCommandState(b.dataset.state); } catch (e) { /* ignore */ }
      b.classList.toggle('active', on);
    }
    const el = anchorEl();
    const heading = el && el.closest('h2, h3, h4');
    styleSel.value = heading && bodyEl.contains(heading) ? heading.tagName.toLowerCase() : 'p';
    toolbar.querySelector('[data-cmd="quote"]').classList.toggle('active', !!(el && el.closest('blockquote')));
    toolbar.querySelector('[data-cmd="code"]').classList.toggle('active', !!(el && el.closest('pre')));
  }
  function afterChange() {
    normalize();
    schedule();
    updateToolbar();
  }
  function exec(name, value) {
    restore();
    document.execCommand(name, false, value);
    afterChange();
  }
  // Chrome moves the caret to the start of the line when it makes a list; put it back.
  function execList(name) {
    restore();
    let offset = -1;
    if (sel().rangeCount && sel().isCollapsed) {
      const r = sel().getRangeAt(0);
      const block = topBlock(r.startContainer, r.startOffset);
      if (block) {
        const before = document.createRange();
        before.selectNodeContents(block);
        before.setEnd(r.startContainer, r.startOffset);
        offset = before.toString().length;
      }
    }
    document.execCommand(name, false);
    normalize();
    if (offset >= 0 && sel().rangeCount) {
      const block = topBlock(sel().anchorNode, sel().anchorOffset);
      const walker = block && document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let n = walker && walker.nextNode(); n; n = walker.nextNode()) {
        if (offset <= n.length) {
          const r = document.createRange();
          r.setStart(n, offset);
          r.collapse(true);
          sel().removeAllRanges();
          sel().addRange(r);
          saved = r.cloneRange();
          break;
        }
        offset -= n.length;
      }
    }
    afterChange();
  }
  const inFigure = () => { const el = anchorEl(); return !!(el && el.closest('figure')); };

  /* --- block commands --- */
  function toggleQuote() {
    restore();
    if (!sel().rangeCount) return;
    const r = sel().getRangeAt(0);
    const start = topBlock(r.startContainer, r.startOffset);
    const end = topBlock(r.endContainer, r.endOffset);
    if (!start || !end) return;
    const keep = [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
    if (start === end && start.nodeName === 'BLOCKQUOTE') {
      while (start.firstChild) bodyEl.insertBefore(start.firstChild, start);
      start.remove();
    } else {
      const nodes = [];
      for (let n = start; n; n = n.nextSibling) { nodes.push(n); if (n === end) break; }
      const bq = document.createElement('blockquote');
      bodyEl.insertBefore(bq, start);
      for (const n of nodes) {
        if (n.nodeName === 'BLOCKQUOTE') { while (n.firstChild) bq.appendChild(n.firstChild); n.remove(); }
        else bq.appendChild(n);
      }
    }
    try {
      const r2 = document.createRange();
      r2.setStart(keep[0], keep[1]);
      r2.setEnd(keep[2], keep[3]);
      sel().removeAllRanges();
      sel().addRange(r2);
      saved = r2.cloneRange();
    } catch (e) { /* selection was at block level; leave it */ }
    afterChange();
  }

  function makeFigure(src) {
    const fig = document.createElement('figure');
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    fig.append(img, document.createElement('figcaption'));
    dressFigure(fig);
    return fig;
  }
  function dressFigure(fig) {
    fig.contentEditable = 'false';
    let cap = fig.querySelector('figcaption');
    if (!cap) { cap = document.createElement('figcaption'); fig.appendChild(cap); }
    cap.contentEditable = 'true';
    if (!cap.textContent.trim()) cap.textContent = '';
  }
  async function insertImages(files) {
    const images = [...files].filter(f => f.type.startsWith('image/'));
    if (!images.length) return;
    let anchor = saved ? topBlock(saved.startContainer, saved.startOffset) : null;
    for (const file of images) {
      let src;
      try { src = await fileToDataURL(file); } catch (e) { continue; }
      if (!bodyEl.isConnected) return;
      const fig = makeFigure(src);
      if (anchor && anchor.parentNode === bodyEl) {
        if (anchor.nodeName === 'P' && isBlank(anchor)) anchor.replaceWith(fig);
        else anchor.after(fig);
      } else bodyEl.appendChild(fig);
      anchor = fig;
    }
    if (!anchor || anchor.nodeName !== 'FIGURE') return;
    let next = anchor.nextElementSibling;
    if (!next || next.tagName !== 'P') { next = newParagraph(); anchor.after(next); }
    bodyEl.focus();
    placeCaret(next);
    afterChange();
  }

  /* --- links --- */
  let linkTarget = null;
  function openLink() {
    const el = anchorEl();
    linkTarget = el ? el.closest('a') : null;
    linkInput.value = linkTarget ? linkTarget.getAttribute('href') : '';
    linkPop.hidden = false;
    linkInput.focus();
    linkInput.select();
  }
  function closeLink() { linkPop.hidden = true; }
  function applyLink() {
    let url = linkInput.value.trim();
    closeLink();
    if (!url) return;
    if (!/^(https?:|mailto:)/i.test(url)) url = 'https://' + url;
    if (linkTarget) { linkTarget.setAttribute('href', url); restore(); afterChange(); }
    else if (!saved || saved.collapsed) exec('insertHTML', `<a href="${esc(url)}">${esc(url)}</a>`);
    else exec('createLink', url);
  }
  function removeLink() {
    closeLink();
    if (linkTarget) linkTarget.replaceWith(...linkTarget.childNodes);
    bodyEl.focus();
    afterChange();
  }
  linkPop.addEventListener('click', e => {
    const b = e.target.closest('[data-link]');
    if (b) (b.dataset.link === 'apply' ? applyLink : removeLink)();
  });
  linkInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
    if (e.key === 'Escape') { closeLink(); restore(); }
  });

  /* --- toolbar --- */
  toolbar.addEventListener('mousedown', e => { if (e.target.closest('button[data-cmd]')) e.preventDefault(); });
  toolbar.addEventListener('click', e => {
    const b = e.target.closest('button[data-cmd]');
    if (!b) return;
    const cmd = b.dataset.cmd;
    if (cmd === 'link') return linkPop.hidden ? openLink() : closeLink();
    if (cmd === 'image') return imageInput.click();
    if (cmd === 'bold' || cmd === 'italic' || cmd === 'strikeThrough') return exec(cmd);
    if (inFigure()) return;
    if (cmd === 'quote') return toggleQuote();
    if (cmd === 'code') { const el = anchorEl(); return exec('formatBlock', el && el.closest('pre') ? 'p' : 'pre'); }
    if (cmd === 'hr') return exec('insertHTML', '<hr><p><br></p>');
    execList(cmd);
  });
  styleSel.addEventListener('change', () => { if (!inFigure()) exec('formatBlock', styleSel.value); });
  imageInput.onchange = () => { const files = [...imageInput.files]; imageInput.value = ''; insertImages(files); };

  /* --- typing --- */
  function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  for (const el of [titleEl, subtitleEl]) {
    el.addEventListener('input', () => {
      if (el.value.includes('\n')) el.value = el.value.replace(/\n+/g, ' ');
      grow(el);
      schedule();
    });
    grow(el);
  }
  titleEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); subtitleEl.focus(); } });
  subtitleEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); bodyEl.focus(); placeCaret(bodyEl.firstElementChild || bodyEl); }
  });

  bodyEl.addEventListener('input', afterChange);
  bodyEl.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openLink(); return; }
    if (e.key !== 'Enter' || e.shiftKey || !sel().rangeCount) return;
    const node = sel().anchorNode;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const cap = el.closest('figcaption');
    if (cap) { // Enter in a caption moves to the paragraph after the image
      e.preventDefault();
      const fig = cap.closest('figure');
      let next = fig.nextElementSibling;
      if (!next || next.tagName !== 'P') { next = newParagraph(); fig.after(next); }
      bodyEl.focus();
      placeCaret(next);
      return;
    }
    const p = el.closest('blockquote > p');
    if (p && sel().isCollapsed && isBlank(p) && !p.nextSibling) { // Enter on an empty last line leaves the quote
      e.preventDefault();
      const bq = p.parentNode;
      bq.after(p);
      if (!bq.firstChild) bq.remove();
      placeCaret(p);
      afterChange();
    }
  });
  bodyEl.addEventListener('paste', e => {
    const cd = e.clipboardData;
    if (!cd) return;
    e.preventDefault();
    const images = [...cd.files].filter(f => f.type.startsWith('image/'));
    if (images.length) { insertImages(images); return; }
    let text = cd.getData('text/plain');
    if (!text) return;
    if (e.target.closest && e.target.closest('figcaption')) text = text.replace(/\s*\n\s*/g, ' ');
    document.execCommand('insertText', false, text);
  });
  bodyEl.addEventListener('dragover', e => {
    if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault();
  });
  bodyEl.addEventListener('drop', e => {
    const files = e.dataTransfer ? [...e.dataTransfer.files] : [];
    if (files.some(f => f.type.startsWith('image/'))) { e.preventDefault(); insertImages(files); }
  });
  bodyEl.addEventListener('click', e => {
    for (const f of bodyEl.querySelectorAll('figure.selected')) f.classList.remove('selected');
    if (e.target.tagName === 'IMG' && e.target.closest('figure')) {
      const fig = e.target.closest('figure');
      fig.classList.add('selected');
      sel().removeAllRanges();
      const r = document.createRange();
      r.setStartAfter(fig);
      r.collapse(true);
      saved = r;
    }
  });

  const onSelection = () => {
    const s = sel();
    if (s.rangeCount && bodyEl.contains(s.anchorNode)) { saved = s.getRangeAt(0).cloneRange(); updateToolbar(); }
  };
  const onKey = e => {
    const fig = bodyEl.querySelector('figure.selected');
    if (!fig) return;
    const typing = document.activeElement && document.activeElement.closest('figcaption, textarea, input');
    if ((e.key === 'Backspace' || e.key === 'Delete') && !typing) {
      e.preventDefault();
      const next = fig.nextElementSibling;
      fig.remove();
      normalize();
      bodyEl.focus();
      placeCaret(next && next.isConnected ? next : bodyEl.lastElementChild);
      afterChange();
    }
  };
  const onHide = () => { if (document.hidden) save(); };
  document.addEventListener('selectionchange', onSelection);
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onHide);

  /* --- header actions --- */
  $('[data-act="publish"]').onclick = async () => {
    if (isEmpty()) { titleEl.focus(); return; }
    await save();
    if (post.status === 'draft') {
      post.status = 'published';
      post.publishedAt = post.publishedAt || Date.now();
      await store.save(post);
    }
    location.hash = page ? '#/about' : '#/p/' + id;
  };
  const delBtn = $('[data-act="delete"]');
  if (delBtn) delBtn.onclick = async () => {
    if (!isEmpty() && !confirm('Delete this letter? This cannot be undone.')) return;
    gone = true;
    await chain;
    await store.del(id);
    location.hash = post.status === 'published' ? '#/' : '#/drafts';
  };

  leave = async () => {
    document.removeEventListener('selectionchange', onSelection);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onHide);
    imageInput.onchange = null;
    if (gone) return;
    await save();
    if (post.status === 'draft' && isEmpty()) await store.del(id); // unused "New letter"
  };

  normalize();
  updateToolbar();
  if (!post.title) titleEl.focus();
}

/* ---------- backup ---------- */

async function exportBackup() {
  const data = { app: 'letters-from-a-butterfly', version: 1, exportedAt: Date.now(), posts: await store.listFull() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `letters-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cleanPost(p) {
  const num = v => (Number.isFinite(+v) ? +v : 0);
  const str = v => (typeof v === 'string' ? v : '');
  const id = str(p && p.id);
  if (!id) return null;
  return {
    id,
    status: id === 'about' ? 'page' : p.status === 'published' ? 'published' : 'draft',
    title: str(p.title),
    subtitle: str(p.subtitle),
    html: sanitize(str(p.html)),
    excerpt: str(p.excerpt),
    cover: /^data:image\//.test(str(p.cover)) ? p.cover : '',
    createdAt: num(p.createdAt),
    updatedAt: num(p.updatedAt),
    publishedAt: num(p.publishedAt),
  };
}

// Adds posts from a backup file. A post already here is kept unless the backup's copy is newer.
importInput.onchange = async () => {
  const file = importInput.files[0];
  importInput.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const posts = Array.isArray(data) ? data : data.posts;
    if (!Array.isArray(posts)) throw new Error('no posts');
    const have = new Map((await store.list()).map(p => [p.id, p.updatedAt]));
    let added = 0;
    for (const raw of posts) {
      const post = cleanPost(raw);
      if (!post || (have.has(post.id) && have.get(post.id) >= post.updatedAt)) continue;
      await store.save(post);
      added++;
    }
    alert(`Imported ${added} of ${posts.length} entries.`);
  } catch (err) {
    alert('That file is not a backup from this journal.');
  }
  route();
};

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
window.addEventListener('hashchange', route);
route();
})();
