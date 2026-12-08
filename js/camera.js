// Live camera viewfinder, frame capture/resize, object-fit: cover tap mapping,
// album photo loading, and a built-in canvas demo scene.

const QUALITY = 0.78;

export async function startCamera(video, facingMode = 'environment') {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not expose a live camera here. Choose a photo or try the demo scene.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 960 },
    },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  return stream;
}

export function stopCamera(video, stream) {
  const s = stream || video?.srcObject;
  if (s && typeof s.getTracks === 'function') {
    s.getTracks().forEach((track) => track.stop());
  }
  if (video) video.srcObject = null;
}

function drawResized(source, maxEdge) {
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) throw new Error('Image frame is not ready yet.');
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function captureVideoFrame(video, maxEdge = 576) {
  const displayCanvas = drawResized(video, Math.max(maxEdge, 960));
  const aiCanvas = drawResized(video, maxEdge);
  return {
    displayUrl: displayCanvas.toDataURL('image/jpeg', 0.84),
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
        const displayCanvas = drawResized(img, Math.max(maxEdge, 960));
        const aiCanvas = drawResized(img, maxEdge);
        resolve({
          displayUrl: displayCanvas.toDataURL('image/jpeg', 0.84),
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

// Re-encode an already loaded data URL at a smaller edge if image-size setting changes.
export function resizeDataUrl(dataUrl, maxEdge = 576) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        resolve(drawResized(img, maxEdge).toDataURL('image/jpeg', QUALITY));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Could not prepare image for AI.'));
    img.src = dataUrl;
  });
}

// Maps a tap inside an `object-fit: cover` media container to:
// - uiX, uiY (0..100): exact reticle position on the stage element
// - imgX, imgY (0..100): exact coordinate on the underlying natural image sent to AI
export function mapTapToFocus(clientX, clientY, containerEl, naturalW, naturalH) {
  const rect = containerEl.getBoundingClientRect();
  const relX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  const relY = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));

  if (!naturalW || !naturalH || !rect.width || !rect.height) {
    return {
      uiX: relX * 100,
      uiY: relY * 100,
      x: relX * 100,
      y: relY * 100,
    };
  }

  const boxRatio = rect.width / rect.height;
  const imgRatio = naturalW / naturalH;
  let imgX = relX;
  let imgY = relY;

  if (imgRatio > boxRatio) {
    // Media is wider than container: cropped left & right.
    const visibleFrac = boxRatio / imgRatio;
    const offset = (1 - visibleFrac) / 2;
    imgX = offset + relX * visibleFrac;
  } else if (imgRatio < boxRatio) {
    // Media is taller than container: cropped top & bottom.
    const visibleFrac = imgRatio / boxRatio;
    const offset = (1 - visibleFrac) / 2;
    imgY = offset + relY * visibleFrac;
  }

  return {
    uiX: relX * 100,
    uiY: relY * 100,
    x: Math.max(0, Math.min(100, imgX * 100)),
    y: Math.max(0, Math.min(100, imgY * 100)),
  };
}

// Generates a crisp painted live-oak canopy illustration so the Demo mode works
// offline and needs no external image assets.
export function makeDemoScene() {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 680;
  const ctx = canvas.getContext('2d');

  // Warm coastal sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, '#c8dfda');
  sky.addColorStop(0.55, '#f2e8cf');
  sky.addColorStop(1, '#d8c59e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Soft sun glow
  const sun = ctx.createRadialGradient(690, 190, 15, 690, 190, 220);
  sun.addColorStop(0, 'rgba(255, 249, 224, 0.95)');
  sun.addColorStop(1, 'rgba(255, 249, 224, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Distant marsh line
  ctx.fillStyle = '#7b8f74';
  ctx.beginPath();
  ctx.moveTo(0, 560);
  ctx.quadraticCurveTo(320, 520, 620, 555);
  ctx.quadraticCurveTo(820, 575, 960, 540);
  ctx.lineTo(960, 680);
  ctx.lineTo(0, 680);
  ctx.closePath();
  ctx.fill();

  // Layered live oak foliage mass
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

  // Gnarled trunk and cantilevered live oak limbs
  ctx.strokeStyle = '#332820';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawLimb = (pts, width) => {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  };

  drawLimb([[340, 680], [360, 530], [395, 420], [450, 320]], 54);
  drawLimb([[380, 445], [240, 380], [110, 345], [25, 360]], 30);
  drawLimb([[415, 380], [565, 330], [725, 305], [885, 330]], 28);
  drawLimb([[445, 325], [475, 220], [540, 150]], 20);
  drawLimb([[240, 380], [190, 275], [140, 210]], 16);
  drawLimb([[585, 326], [655, 235], [735, 195]], 16);

  // Hanging Spanish moss festoons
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

  // Sunlit edge highlights on limbs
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
