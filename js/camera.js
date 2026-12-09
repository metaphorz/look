// Live camera viewfinder with hybrid pinch-to-zoom (hardware zoom where supported +
// crisp high-res sensor-crop zoom everywhere else), WYSIWYG frame capture, and photo upload.

const QUALITY = 0.78;
export const MAX_ZOOM = 5.0;

export async function startCamera(video, facingMode = 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not expose a live camera here. Choose a photo or try the demo scene.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();

  // Inspect hardware zoom support (available on many Android browsers and newer WebKit builds).
  const track = stream.getVideoTracks()[0] || null;
  let hwZoom = null;
  try {
    const caps = track?.getCapabilities?.();
    if (caps?.zoom && Number.isFinite(caps.zoom.min) && Number.isFinite(caps.zoom.max) && caps.zoom.max > caps.zoom.min) {
      hwZoom = {
        min: Math.max(1, caps.zoom.min),
        max: caps.zoom.max,
        step: caps.zoom.step || 0.1,
      };
    }
  } catch {
    hwZoom = null;
  }

  return { stream, track, hwZoom };
}

export function stopCamera(video, stream) {
  const s = stream || video?.srcObject;
  if (s && typeof s.getTracks === 'function') {
    s.getTracks().forEach((track) => track.stop());
  }
  if (video) {
    video.srcObject = null;
    video.style.removeProperty('--digital-zoom');
  }
}

// Applies desired total zoom (1..MAX_ZOOM), using native hardware zoom first and
// smooth CSS scale + capture crop for any remainder (or on browsers without hardware zoom).
export async function applyZoom({ track, hwZoom, video, totalZoom }) {
  const clamped = Math.max(1, Math.min(MAX_ZOOM, totalZoom));
  let hardwarePart = 1;
  let digitalPart = clamped;

  if (track && hwZoom) {
    hardwarePart = Math.max(hwZoom.min, Math.min(hwZoom.max, clamped));
    digitalPart = clamped / hardwarePart;
    try {
      await track.applyConstraints({ advanced: [{ zoom: hardwarePart }] });
    } catch {
      // Fallback cleanly to digital zoom if the camera rejects the constraint.
      hardwarePart = 1;
      digitalPart = clamped;
    }
  }

  if (video) {
    video.style.setProperty('--digital-zoom', digitalPart.toFixed(4));
  }
  return { totalZoom: clamped, hardwareZoom: hardwarePart, digitalZoom: digitalPart };
}

function drawCropResized(source, sx, sy, sw, sh, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Captures the EXACT zoomed region visible inside the viewfinder (`object-fit: cover` + digitalZoom).
export function captureVideoFrame(video, { maxEdge = 576, digitalZoom = 1, stageEl = null } = {}) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error('Camera frame is not ready yet.');

  // First match the `object-fit: cover` crop displayed inside the stage.
  let visW = vw;
  let visH = vh;
  if (stageEl) {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const boxRatio = rect.width / rect.height;
      const vidRatio = vw / vh;
      if (vidRatio > boxRatio) {
        visW = vh * boxRatio;
      } else if (vidRatio < boxRatio) {
        visH = vw / boxRatio;
      }
    }
  }

  // Then apply the digital pinch-zoom crop centered on the viewfinder.
  const z = Math.max(1, digitalZoom || 1);
  const sw = visW / z;
  const sh = visH / z;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;

  const displayCanvas = drawCropResized(video, sx, sy, sw, sh, Math.max(maxEdge, 960));
  const aiCanvas = drawCropResized(video, sx, sy, sw, sh, maxEdge);
  return {
    displayUrl: displayCanvas.toDataURL('image/jpeg', 0.85),
    aiUrl: aiCanvas.toDataURL('image/jpeg', QUALITY),
    width: displayCanvas.width,
    height: displayCanvas.height,
  };
}

export function loadImageFile(file, maxEdge = 576) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const displayCanvas = drawCropResized(img, 0, 0, w, h, Math.max(maxEdge, 960));
        const aiCanvas = drawCropResized(img, 0, 0, w, h, maxEdge);
        resolve({
          displayUrl: displayCanvas.toDataURL('image/jpeg', 0.85),
          aiUrl: aiCanvas.toDataURL('image/jpeg', QUALITY),
          width: displayCanvas.width,
          height: displayCanvas.height,
        });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not open that image. Try a JPEG, PNG, or WebP photo.'));
    };
    img.src = objectUrl;
  });
}

export function resizeDataUrl(dataUrl, maxEdge = 576) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = drawCropResized(img, 0, 0, img.naturalWidth, img.naturalHeight, maxEdge);
        resolve(c.toDataURL('image/jpeg', QUALITY));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Could not prepare image for AI.'));
    img.src = dataUrl;
  });
}

// Built-in coastal live-oak canopy illustration so Demo mode works offline with no assets.
export function makeDemoScene() {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 680;
  const ctx = canvas.getContext('2d');

  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, '#c8dfda');
  sky.addColorStop(0.55, '#f2e8cf');
  sky.addColorStop(1, '#d8c59e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const sun = ctx.createRadialGradient(690, 190, 15, 690, 190, 220);
  sun.addColorStop(0, 'rgba(255, 249, 224, 0.95)');
  sun.addColorStop(1, 'rgba(255, 249, 224, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#7b8f74';
  ctx.beginPath();
  ctx.moveTo(0, 560);
  ctx.quadraticCurveTo(320, 520, 620, 555);
  ctx.quadraticCurveTo(820, 575, 960, 540);
  ctx.lineTo(960, 680);
  ctx.lineTo(0, 680);
  ctx.closePath();
  ctx.fill();

  const foliage = [
    [220, 190, 190, '#1f4534'],
    [430, 150, 210, '#183a2b'],
    [650, 180, 185, '#244d3b'],
    [130, 260, 150, '#2a5642'],
    [520, 230, 165, '#1d4131'],
    [780, 250, 150, '#2c5b45'],
  ];
  for (const [x, y, r, color] of foliage) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = '#332820';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const drawLimb = (pts, width) => {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  };

  drawLimb([[340, 680], [360, 530], [395, 420], [450, 320]], 54);
  drawLimb([[380, 445], [240, 380], [110, 345], [25, 360]], 30);
  drawLimb([[415, 380], [565, 330], [725, 305], [885, 330]], 28);
  drawLimb([[445, 325], [475, 220], [540, 150]], 20);
  drawLimb([[240, 380], [190, 275], [140, 210]], 16);
  drawLimb([[585, 326], [655, 235], [735, 195]], 16);

  ctx.strokeStyle = 'rgba(182, 193, 178, 0.88)';
  const mossSpots = [
    [140, 352, 130], [210, 370, 155], [285, 396, 115],
    [495, 346, 145], [575, 330, 170], [665, 314, 150],
    [760, 315, 130], [835, 326, 105], [430, 260, 125],
  ];
  for (const [mx, my, len] of mossSpots) {
    for (let s = -2; s <= 2; s += 1) {
      ctx.lineWidth = 3.2 - Math.abs(s) * 0.45;
      ctx.beginPath();
      ctx.moveTo(mx + s * 6, my);
      ctx.quadraticCurveTo(
        mx + s * 9 + 10,
        my + len * 0.5,
        mx + s * 5 - 4,
        my + len * (0.78 + (Math.abs(s) % 2) * 0.16),
      );
      ctx.stroke();
    }
  }

  ctx.strokeStyle = 'rgba(240, 216, 168, 0.35)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(418, 368);
  ctx.lineTo(566, 319);
  ctx.lineTo(722, 294);
  ctx.stroke();

  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { displayUrl: url, aiUrl: url, width: canvas.width, height: canvas.height };
}
