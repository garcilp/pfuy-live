// Places a full-body character image in a panel. The image is as large as the panel allows, or larger
// if its head would be smaller than the panel's head size, so characters match whatever their shape.
// The panel's stylesheet sets the --art-* values (see .char-art in css/foundation.css); image sizes,
// eye positions and head sizes come from js/character-art-data.js (scripts/build_character_art.py).
window.characterArt = (() => {
  const esc = value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  // src: assets/renders/<game>/full|portraits/<slug>.webp. A portrait resolves to its full-body pose.
  function find(src) {
    const match = /^(.*assets\/renders\/)([^/]+)\/(full|portraits)\/([^/]+)\.(?:webp|png)$/.exec(src || '');
    const game = match && window.CHARACTER_ART?.[match[2]];
    if (!game) return null;
    const portrait = match[3] === 'portraits', slug = decodeURIComponent(match[4]);
    const kind = portrait && game.poses?.[slug] ? 'poses' : 'full', row = game[kind]?.[slug];
    if (!row) return null;
    const [width, height, x, y, head, flip] = row;
    return { src: `${match[1]}${match[2]}/${kind}/${match[4]}.webp`, width, height, x, y, head, flip: portrait && Boolean(flip) };
  }

  // The values one image needs, as inline style.
  const vars = (art, flip) => `--w:${art.width};--h:${art.height};--ex:${flip ? +(1 - art.x).toFixed(3) : art.x};--ey:${art.y};--head:${art.head}`;

  // flip mirrors the image on top of its own portrait direction. fallback: image to try if src fails.
  function html(src, { cls = '', alt = '', flip = false, lazy = false, fallback = '' } = {}) {
    if (!src) return '';
    const art = find(src), mirrored = flip !== Boolean(art?.flip);
    const failed = fallback && fallback !== src
      ? `this.onerror=()=>this.parentNode.remove();this.removeAttribute('style');this.parentNode.classList.add('is-plain');this.src='${esc(fallback)}'`
      : 'this.parentNode.remove()';
    return `<span class="char-art${art ? '' : ' is-plain'}${mirrored ? ' is-mirrored' : ''}${cls ? ` ${cls}` : ''}"><img src="${esc(art ? art.src : src)}" alt="${esc(alt)}"${alt ? ` title="${esc(alt)}"` : ''}${art ? ` style="${vars(art, mirrored)}"` : ''}${lazy ? ' loading="lazy"' : ''} onerror="${failed}"></span>`;
  }

  // The same placement for canvas drawings: {left, top, width, height} inside a boxW x boxH box.
  function place(art, boxW, boxH, { left = 0, right = 1, head = .38, x = .5, y = .38, top = .04, bleed = 1, flip = false } = {}) {
    const ratio = art.width / art.height, room = (right - left) * boxW;
    const height = Math.max(Math.min(bleed * room / ratio, boxH), head / art.head * boxH), width = height * ratio;
    const from = left * boxW, to = right * boxW - width, eye = flip ? 1 - art.x : art.x;
    return {
      left: Math.min(Math.max(x * boxW - eye * width, Math.min(from, to)), Math.max(from, to)),
      top: Math.max(Math.min(y * boxH - art.y * height, top * boxH), boxH - height), width, height
    };
  }

  return { find, vars, html, place };
})();
