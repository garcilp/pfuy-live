// Shared zoom/crop box for player pictures.
// Used by the PR creator (ranking-creator.html) and the admin panel (admin.html).
// Usage: PhotoCrop.open(file, croppedFile => { ... }, { onCancel, shape })
// shape: 'portrait' (default, PR pictures, 360x440) or 'square' (player profile pictures, 540x540).
(function () {
  const SHAPES = {
    portrait: { viewW: 240, viewH: 293, exportW: 360, exportH: 440 },
    square: { viewW: 280, viewH: 280, exportW: 540, exportH: 540 }
  };
  let shape = SHAPES.portrait;

  let modalFile = null;
  let imageObj = null;
  let scale = 1;
  let baseScale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartOffsetX = 0;
  let dragStartOffsetY = 0;
  let onApply = null;
  let onCancel = null;
  let bound = false;

  const byId = id => document.getElementById(id);

  function ensureModal() {
    let modal = byId('crop-modal');
    if (modal) return modal;
    modal = document.createElement('dialog');
    modal.id = 'crop-modal';
    modal.className = 'player-select-modal glass crop-modal';
    modal.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 id="cropModalTitle" data-i18n="creator.modal.cropTitle">Crop Player Picture</h2>
        <div id="cropModalSub" class="sub muted" data-i18n="creator.modal.cropSub">Drag image to adjust crop position and use the slider to zoom</div>
      </div>
      <button type="button" class="x glass pill" id="closeCropModalBtn" aria-label="Close">×</button>
    </div>
    <div class="crop-modal-body">
      <div class="crop-viewport" id="cropViewport">
        <canvas id="cropCanvas" width="240" height="293"></canvas>
      </div>
      <div class="crop-controls">
        <div class="crop-control-group">
          <label for="cropZoomSlider" class="sub mono" id="cropZoomLabel" data-i18n="creator.modal.zoom">ZOOM</label>
          <input type="range" id="cropZoomSlider" min="1" max="3" step="0.01" value="1" class="crop-zoom-slider">
        </div>
      </div>
    </div>
    <div class="crop-modal-footer">
      <button type="button" class="btn glass pill" id="cancelCropBtn" data-i18n="creator.modal.cancel">Cancel</button>
      <button type="button" class="btn glass pill crop-apply-btn" id="applyCropBtn" data-i18n="creator.modal.applyPicture">Apply Picture</button>
    </div>`;
    document.body.appendChild(modal);
    if (window.i18n && typeof window.i18n.applyTranslations === 'function') {
      window.i18n.applyTranslations(modal);
    }
    return modal;
  }

  function bindEvents() {
    if (bound) return;
    bound = true;

    document.addEventListener('click', e => {
      if (!e.target.closest || !e.target.closest('#crop-modal')) return;
      if (e.target.closest('#closeCropModalBtn') || e.target.id === 'cancelCropBtn') {
        e.preventDefault();
        cancel();
      } else if (e.target === byId('crop-modal')) {
        cancel();
      } else if (e.target.id === 'applyCropBtn') {
        e.preventDefault();
        confirm();
      }
    });

    document.addEventListener('cancel', e => {
      // Escape key closes the dialog: treat it like Cancel.
      if (e.target && e.target.id === 'crop-modal') {
        e.preventDefault();
        cancel();
      }
    }, true);

    document.addEventListener('input', e => {
      if (e.target.id === 'cropZoomSlider') zoomTo(parseFloat(e.target.value));
    });

    const startDrag = (x, y) => {
      isDragging = true;
      dragStartX = x;
      dragStartY = y;
      dragStartOffsetX = offsetX;
      dragStartOffsetY = offsetY;
    };
    const moveDrag = (x, y) => {
      if (!isDragging || !imageObj) return;
      offsetX = dragStartOffsetX + (x - dragStartX);
      offsetY = dragStartOffsetY + (y - dragStartY);
      clampOffsets();
      draw();
    };

    document.addEventListener('mousedown', e => {
      if (e.target.closest && e.target.closest('#cropViewport')) {
        e.preventDefault();
        startDrag(e.clientX, e.clientY);
      }
    });
    document.addEventListener('mousemove', e => moveDrag(e.clientX, e.clientY));
    document.addEventListener('mouseup', () => { isDragging = false; });

    document.addEventListener('touchstart', e => {
      if (e.target.closest && e.target.closest('#cropViewport') && e.touches[0]) {
        startDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (e.touches[0]) moveDrag(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    document.addEventListener('touchend', () => { isDragging = false; });

    document.addEventListener('wheel', e => {
      if (!(e.target.closest && e.target.closest('#cropViewport')) || !imageObj) return;
      e.preventDefault();
      const slider = byId('cropZoomSlider');
      if (slider) {
        const delta = e.deltaY > 0 ? -0.08 : 0.08;
        const nextVal = Math.min(3, Math.max(1, parseFloat(slider.value) + delta));
        slider.value = nextVal;
        zoomTo(nextVal);
      }
    }, { passive: false });
  }

  function open(file, applyCallback, options = {}) {
    if (!file) return;
    const modal = ensureModal();
    bindEvents();
    modalFile = file;
    onApply = applyCallback;
    onCancel = options.onCancel || null;
    shape = SHAPES[options.shape] || SHAPES.portrait;
    const viewport = byId('cropViewport');
    if (viewport) {
      viewport.style.width = `${shape.viewW}px`;
      viewport.style.height = `${shape.viewH}px`;
    }

    const reader = new FileReader();
    reader.onload = e => {
      imageObj = new Image();
      imageObj.onload = () => {
        setupCanvas();
        if (typeof modal.showModal === 'function') {
          if (!modal.open) modal.showModal();
        } else {
          modal.setAttribute('open', '');
        }
      };
      imageObj.onerror = () => {
        // Not a decodable image: hand the original file back untouched.
        finish(modalFile);
      };
      imageObj.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function close() {
    const modal = byId('crop-modal');
    if (modal) {
      if (typeof modal.close === 'function') {
        if (modal.open) modal.close();
      } else {
        modal.removeAttribute('open');
      }
    }
    modalFile = null;
    imageObj = null;
    isDragging = false;
    onApply = null;
    onCancel = null;
  }

  function finish(resultFile) {
    const cb = onApply;
    close();
    if (cb && resultFile) cb(resultFile);
  }

  function cancel() {
    const cb = onCancel;
    close();
    if (cb) cb();
  }

  function setupCanvas() {
    const canvas = byId('cropCanvas');
    const slider = byId('cropZoomSlider');
    if (!canvas || !imageObj) return;
    canvas.width = shape.viewW;
    canvas.height = shape.viewH;
    baseScale = Math.max(canvas.width / imageObj.width, canvas.height / imageObj.height);
    scale = baseScale;
    if (slider) slider.value = 1;
    offsetX = (canvas.width - imageObj.width * scale) / 2;
    offsetY = (canvas.height - imageObj.height * scale) / 2;
    draw();
  }

  function draw() {
    const canvas = byId('cropCanvas');
    if (!canvas || !imageObj) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imageObj, offsetX, offsetY, imageObj.width * scale, imageObj.height * scale);
  }

  function zoomTo(newZoom) {
    const canvas = byId('cropCanvas');
    if (!canvas || !imageObj) return;
    const oldScale = scale;
    const newScale = baseScale * newZoom;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    offsetX = cx - (cx - offsetX) * (newScale / oldScale);
    offsetY = cy - (cy - offsetY) * (newScale / oldScale);
    scale = newScale;
    clampOffsets();
    draw();
  }

  function clampOffsets() {
    const canvas = byId('cropCanvas');
    if (!canvas || !imageObj) return;
    const minX = canvas.width - imageObj.width * scale;
    const minY = canvas.height - imageObj.height * scale;
    offsetX = Math.min(0, Math.max(minX, offsetX));
    offsetY = Math.min(0, Math.max(minY, offsetY));
  }

  function confirm() {
    const canvas = byId('cropCanvas');
    if (!canvas || !imageObj) {
      finish(modalFile);
      return;
    }
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = shape.exportW;
    exportCanvas.height = shape.exportH;
    const exportCtx = exportCanvas.getContext('2d');
    const ratio = exportCanvas.width / canvas.width;
    exportCtx.drawImage(
      imageObj,
      offsetX * ratio,
      offsetY * ratio,
      imageObj.width * scale * ratio,
      imageObj.height * scale * ratio
    );
    const original = modalFile;
    // PR pictures go out as WebP (a tenth of the PNG size). Profile pictures
    // stay PNG because profiles look for <playerId>.png.
    const wantWebp = shape === SHAPES.portrait;
    const type = wantWebp ? 'image/webp' : 'image/png';
    exportCanvas.toBlob(blob => {
      if (!blob) { finish(original); return; }
      // Browsers that can't encode WebP hand back a PNG instead.
      const extension = blob.type === 'image/webp' ? 'webp' : 'png';
      finish(new File([blob], `player-portrait.${extension}`, { type: blob.type || 'image/png' }));
    }, type, 0.85);
  }

  window.PhotoCrop = { open, close };
})();
