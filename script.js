// ====== КОНСТАНТЫ И ГЛОБАЛЬНЫЕ ПЕРЕМЕННЫЕ ======
const LINE_COLOR = '#00FF00';
const LINE_WIDTH = 1;
const MAX_ZOOM = 10;
const MIN_ZOOM = 1;
const ZOOM_STEP = 0.2;
const LINE_HIT_THRESHOLD = 15;
const MIN_LINE_LENGTH = 5;

let currentImage = null;
let zoomLevel = 1;
let offsetX = 0;
let offsetY = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let isDrawingLine = false;
let isSelectingLine = false;
let lineStartPoint = null;
let currentLine = null;
let lineCanvas = null;
let lineCtx = null;
let selectedLineIndex = -1;
let hoveredLineIndex = -1;
let allLines = [];
let originalImageData = null;
let currentBrightness = 0;
let currentContrast = 0;

// ====== DOM ЭЛЕМЕНТЫ ======
const elements = {
    dropZone: document.getElementById('dropZone'),
    fileInput: document.getElementById('fileInput'),
    previewImage: document.getElementById('previewImage'),
    placeholder: document.getElementById('placeholder'),
    tiffCanvas: document.getElementById('tiffCanvas'),
    actionButtons: document.getElementById('actionButtons'),
    uploadImageBtn: document.getElementById('uploadImageBtn'),
    brightnessBtn: document.getElementById('brightnessBtn'),
    lineBtn: document.getElementById('lineBtn'),
    selectLineBtn: document.getElementById('selectLineBtn'),
    seamBtn: document.getElementById('seamBtn')
};

// ====== ОБРАБОТКА ИЗОБРАЖЕНИЙ ======
function handleImageUpload(file) {
    const isTiff = /\.tiff?$/i.test(file.name);
    isTiff ? processTiffFile(file) : processRegularImage(file);
    currentBrightness = currentContrast = 0;
    originalImageData = null;
}

function processRegularImage(file) {
    const reader = new FileReader();
    reader.onload = e => {
        const img = new Image();
        img.onload = () => initImage(img, e.target.result, file.name);
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function processTiffFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
        try {
            const ifds = UTIF.decode(e.target.result);
            if (!ifds?.length) return;
            
            UTIF.decodeImage(e.target.result, ifds[0]);
            const page = ifds[0];
            
            elements.tiffCanvas.width = page.width;
            elements.tiffCanvas.height = page.height;
            const ctx = elements.tiffCanvas.getContext('2d');
            const rgba = UTIF.toRGBA8(page);
            const imageData = ctx.createImageData(page.width, page.height);
            imageData.data.set(rgba);
            ctx.putImageData(imageData, 0, 0);
            
            const pngDataUrl = elements.tiffCanvas.toDataURL('image/png');
            const img = new Image();
            img.onload = () => initImage(img, pngDataUrl, file.name);
            img.src = pngDataUrl;
        } catch (error) {
            console.error('TIFF processing error:', error);
        }
    };
    reader.readAsArrayBuffer(file);
}

function initImage(img, dataUrl, fileName) {
    saveOriginalImageData(img);
    
    const isPortrait = img.height > img.width;
    const displayWidth = isPortrait ? 500 : 1000;
    const displayHeight = (img.height * displayWidth) / img.width;
    
    currentImage = {
        dataUrl, name: fileName, originalSrc: dataUrl,
        imgElement: img, width: img.width, height: img.height,
        displayWidth, displayHeight, isPortrait
    };
    
    setupImageDisplay(displayWidth, displayHeight, dataUrl);
    resetView();
    initImageZoom();
    initLineCanvas();
}

function saveOriginalImageData(img) {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    originalImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function setupImageDisplay(width, height, src) {
    elements.previewImage.src = src;
    elements.previewImage.style.display = 'block';
    elements.previewImage.style.width = width + 'px';
    elements.previewImage.style.height = height + 'px';
    elements.placeholder.style.display = 'none';
    elements.actionButtons.style.display = 'flex';
    
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) {
        photoFrame.style.width = width + 'px';
        photoFrame.style.height = height + 'px';
        photoFrame.style.minHeight = 'auto';
    }
}

// ====== ЛИНИИ ======
function initLineCanvas() {
    if (!currentImage) return;
    
    document.getElementById('lineCanvas')?.remove();
    
    lineCanvas = document.createElement('canvas');
    lineCanvas.id = 'lineCanvas';
    lineCanvas.style.cssText = `
        position: absolute; top: 0; left: 0;
        width: ${currentImage.displayWidth}px;
        height: ${currentImage.displayHeight}px;
        z-index: 10; cursor: crosshair;
        pointer-events: auto; transform-origin: 0 0;
    `;
    
    lineCanvas.width = currentImage.displayWidth;
    lineCanvas.height = currentImage.displayHeight;
    
    document.querySelector('.photo-frame').appendChild(lineCanvas);
    lineCtx = lineCanvas.getContext('2d');
    allLines = [];
    drawAllLines();
}

function drawAllLines() {
    if (!lineCtx || !lineCanvas) return;
    
    lineCtx.clearRect(0, 0, lineCanvas.width, lineCanvas.height);
    lineCtx.lineCap = lineCtx.lineJoin = 'round';
    
    allLines.forEach((line, idx) => {
        if (idx === selectedLineIndex) {
            lineCtx.strokeStyle = '#FF0000';
            lineCtx.lineWidth = LINE_WIDTH * 2;
        } else if (idx === hoveredLineIndex && isSelectingLine) {
            lineCtx.strokeStyle = '#FFFF00';
            lineCtx.lineWidth = LINE_WIDTH * 1.5;
        } else {
            lineCtx.strokeStyle = LINE_COLOR;
            lineCtx.lineWidth = LINE_WIDTH;
        }
        
        lineCtx.beginPath();
        lineCtx.moveTo(line.start.displayX, line.start.displayY);
        lineCtx.lineTo(line.end.displayX, line.end.displayY);
        lineCtx.stroke();
    });
    
    if (currentLine) {
        lineCtx.setLineDash([5, 5]);
        lineCtx.strokeStyle = LINE_COLOR;
        lineCtx.lineWidth = LINE_WIDTH;
        lineCtx.beginPath();
        lineCtx.moveTo(currentLine.start.displayX, currentLine.start.displayY);
        lineCtx.lineTo(currentLine.end.displayX, currentLine.end.displayY);
        lineCtx.stroke();
        lineCtx.setLineDash([]);
    }
}

// ====== УПРАВЛЕНИЕ ВИДОМ ======
function updateImageTransform() {
    if (!elements.previewImage) return;
    
    const transform = `translate(${offsetX}px, ${offsetY}px) scale(${zoomLevel})`;
    elements.previewImage.style.transform = transform;
    
    if (lineCanvas) {
        lineCanvas.style.transform = transform;
    }
}

function resetView() {
    zoomLevel = 1;
    
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame && currentImage) {
        const containerWidth = photoFrame.clientWidth;
        const containerHeight = photoFrame.clientHeight;
        const scaledWidth = currentImage.displayWidth * zoomLevel;
        const scaledHeight = currentImage.displayHeight * zoomLevel;
        
        if (scaledWidth <= containerWidth && scaledHeight <= containerHeight) {
            offsetX = (containerWidth - scaledWidth) / 2;
            offsetY = (containerHeight - scaledHeight) / 2;
        } else {
            offsetX = offsetY = 0;
        }
    } else {
        offsetX = offsetY = 0;
    }
    
    updateImageTransform();
    updateZoomInfo();
}

function updateZoomInfo() {
    const zoomInfo = document.getElementById('zoomInfo');
    if (zoomInfo) zoomInfo.textContent = Math.round(zoomLevel * 100) + '%';
}

// ====== ЗУМ И ПЕРЕТАСКИВАНИЕ ======
function initImageZoom() {
    const photoFrame = document.querySelector('.photo-frame');
    if (!photoFrame) return;
    
    photoFrame.addEventListener('wheel', handleWheel, { passive: false });
    photoFrame.addEventListener('mousedown', startDrag);
}

function handleWheel(e) {
    if (!currentImage || isDrawingLine || isSelectingLine) return;
    e.preventDefault();
    
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomLevel + delta));
    
    if (Math.abs(newZoom - zoomLevel) < 0.01) return;
    
    zoomLevel = newZoom;
    
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame && currentImage) {
        const containerWidth = photoFrame.clientWidth;
        const containerHeight = photoFrame.clientHeight;
        const scaledWidth = currentImage.displayWidth * zoomLevel;
        const scaledHeight = currentImage.displayHeight * zoomLevel;
        
        if (scaledWidth > containerWidth) {
            offsetX = Math.max(containerWidth - scaledWidth, Math.min(0, offsetX));
        } else {
            offsetX = (containerWidth - scaledWidth) / 2;
        }
        
        if (scaledHeight > containerHeight) {
            offsetY = Math.max(containerHeight - scaledHeight, Math.min(0, offsetY));
        } else {
            offsetY = (containerHeight - scaledHeight) / 2;
        }
    }
    
    updateImageTransform();
    updateZoomInfo();
}

function startDrag(e) {
    if (!currentImage || isDrawingLine || isSelectingLine) return;
    
    e.preventDefault();
    isDragging = true;
    dragStartX = e.clientX - offsetX;
    dragStartY = e.clientY - offsetY;
    
    const photoFrame = document.querySelector('.photo-frame');
    photoFrame.style.cursor = 'grabbing';
    
    document.addEventListener('mousemove', handleDrag);
    document.addEventListener('mouseup', stopDrag);
    document.addEventListener('mouseleave', stopDrag);
}

function handleDrag(e) {
    if (!isDragging) return;
    
    offsetX = e.clientX - dragStartX;
    offsetY = e.clientY - dragStartY;
    
    const transform = `translate(${offsetX}px, ${offsetY}px) scale(${zoomLevel})`;
    elements.previewImage.style.transform = transform;
    
    if (lineCanvas) {
        lineCanvas.style.transform = transform;
    }
}

function stopDrag() {
    if (!isDragging) return;
    
    isDragging = false;
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) {
        photoFrame.style.cursor = isDrawingLine ? 'crosshair' : 
                                 isSelectingLine ? 'pointer' : 'default';
    }
    
    document.removeEventListener('mousemove', handleDrag);
    document.removeEventListener('mouseup', stopDrag);
    document.removeEventListener('mouseleave', stopDrag);
}

// ====== РИСОВАНИЕ ЛИНИЙ ======
function toggleLineDrawing() {
    if (!currentImage) return;
    
    if (isDrawingLine) {
        disableDrawingMode();
    } else {
        if (isSelectingLine) toggleLineSelection();
        enableDrawingMode();
    }
}

function enableDrawingMode() {
    isDrawingLine = true;
    elements.lineBtn.classList.add('active');
    elements.lineBtn.textContent = 'Завершить линию';
    
    if (lineCanvas) lineCanvas.style.cursor = 'crosshair';
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) photoFrame.style.cursor = 'crosshair';
    
    addLineDrawingEvents();
}

function disableDrawingMode() {
    isDrawingLine = false;
    elements.lineBtn.classList.remove('active');
    elements.lineBtn.textContent = 'Построить линию';
    
    if (lineCanvas) lineCanvas.style.cursor = 'default';
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) {
        photoFrame.style.cursor = isDragging ? 'grabbing' : 'default';
    }
    
    removeLineDrawingEvents();
    currentLine = lineStartPoint = null;
    drawAllLines();
}

function addLineDrawingEvents() {
    if (!lineCanvas) return;
    
    lineCanvas.addEventListener('mousedown', handleLineMouseDown);
    document.addEventListener('mousemove', handleLineMouseMove);
    document.addEventListener('mouseup', handleLineMouseUp);
}

function removeLineDrawingEvents() {
    if (!lineCanvas) return;
    
    lineCanvas.removeEventListener('mousedown', handleLineMouseDown);
    document.removeEventListener('mousemove', handleLineMouseMove);
    document.removeEventListener('mouseup', handleLineMouseUp);
}

function handleLineMouseDown(e) {
    if (!isDrawingLine) return;
    
    e.preventDefault();
    e.stopPropagation();
    
    const coords = getImageCoordinates(e);
    lineStartPoint = {
        originalX: coords.originalX, originalY: coords.originalY,
        displayX: coords.displayX, displayY: coords.displayY
    };
    
    currentLine = { start: { ...lineStartPoint }, end: { ...lineStartPoint } };
    drawAllLines();
}

function handleLineMouseMove(e) {
    if (!isDrawingLine || !lineStartPoint) return;
    
    e.preventDefault();
    const coords = getImageCoordinates(e);
    currentLine.end = {
        originalX: coords.originalX, originalY: coords.originalY,
        displayX: coords.displayX, displayY: coords.displayY
    };
    drawAllLines();
}

function handleLineMouseUp(e) {
    if (!isDrawingLine || !lineStartPoint) return;
    
    e.preventDefault();
    e.stopPropagation();
    
    const coords = getImageCoordinates(e);
    const dx = coords.originalX - lineStartPoint.originalX;
    const dy = coords.originalY - lineStartPoint.originalY;
    const length = Math.sqrt(dx * dx + dy * dy);
    
    if (length > MIN_LINE_LENGTH) {
        allLines.push({
            start: {
                originalX: lineStartPoint.originalX, originalY: lineStartPoint.originalY,
                displayX: lineStartPoint.displayX, displayY: lineStartPoint.displayY
            },
            end: {
                originalX: coords.originalX, originalY: coords.originalY,
                displayX: coords.displayX, displayY: coords.displayY
            }
        });
    }
    
    lineStartPoint = currentLine = null;
    drawAllLines();
}

// ====== ВЫБОР ЛИНИЙ ======
function toggleLineSelection() {
    if (!currentImage) return;
    
    if (isSelectingLine) {
        disableSelectionMode();
    } else {
        if (isDrawingLine) toggleLineDrawing();
        enableSelectionMode();
    }
}

function enableSelectionMode() {
    isSelectingLine = true;
    elements.selectLineBtn.classList.add('active');
    elements.selectLineBtn.textContent = 'Завершить выбор';
    
    if (lineCanvas) lineCanvas.style.cursor = 'pointer';
    addLineSelectionEvents();
    drawAllLines();
}

function disableSelectionMode() {
    isSelectingLine = false;
    elements.selectLineBtn.classList.remove('active');
    elements.selectLineBtn.textContent = 'Выбрать линию';
    
    if (lineCanvas) lineCanvas.style.cursor = 'default';
    selectedLineIndex = hoveredLineIndex = -1;
    removeLineSelectionEvents();
    drawAllLines();
}

function addLineSelectionEvents() {
    if (!lineCanvas) return;
    
    lineCanvas.addEventListener('mousemove', handleLineHover);
    lineCanvas.addEventListener('click', handleLineClick);
    document.addEventListener('keydown', handleLineKeyPress);
}

function removeLineSelectionEvents() {
    if (!lineCanvas) return;
    
    lineCanvas.removeEventListener('mousemove', handleLineHover);
    lineCanvas.removeEventListener('click', handleLineClick);
    document.removeEventListener('keydown', handleLineKeyPress);
}

function handleLineHover(e) {
    if (!isSelectingLine) return;
    
    const coords = getImageCoordinates(e);
    const lineIndex = getLineAtPoint(coords.displayX, coords.displayY);
    
    if (lineIndex !== hoveredLineIndex) {
        hoveredLineIndex = lineIndex;
        drawAllLines();
    }
}

function handleLineClick(e) {
    if (!isSelectingLine) return;
    
    const coords = getImageCoordinates(e);
    const lineIndex = getLineAtPoint(coords.displayX, coords.displayY);
    
    if (lineIndex !== -1) {
        selectedLineIndex = lineIndex;
        drawAllLines();
        showLineContextMenu(e, lineIndex);
    } else {
        selectedLineIndex = -1;
        drawAllLines();
    }
}

function handleLineKeyPress(e) {
    if (!isSelectingLine || selectedLineIndex === -1) return;
    
    if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelectedLine();
    } else if (e.key === 'Escape') {
        selectedLineIndex = -1;
        drawAllLines();
    }
}

function pointToLineDistance(px, py, x1, y1, x2, y2) {
    const A = px - x1, B = py - y1;
    const C = x2 - x1, D = y2 - y1;
    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    
    if (lenSq !== 0) param = dot / lenSq;
    
    let xx, yy;
    if (param < 0) {
        xx = x1; yy = y1;
    } else if (param > 1) {
        xx = x2; yy = y2;
    } else {
        xx = x1 + param * C;
        yy = y1 + param * D;
    }
    
    const dx = px - xx, dy = py - yy;
    return Math.sqrt(dx * dx + dy * dy);
}

function getLineAtPoint(x, y) {
    if (!allLines.length) return -1;
    
    for (let i = allLines.length - 1; i >= 0; i--) {
        const line = allLines[i];
        const distance = pointToLineDistance(
            x, y,
            line.start.displayX, line.start.displayY,
            line.end.displayX, line.end.displayY
        );
        
        if (distance < LINE_HIT_THRESHOLD) return i;
    }
    
    return -1;
}

function deleteSelectedLine() {
    if (selectedLineIndex === -1) return;
    allLines.splice(selectedLineIndex, 1);
    selectedLineIndex = hoveredLineIndex = -1;
    drawAllLines();
}

function deleteAllLines() {
    if (allLines.length === 0) return;
    allLines = [];
    selectedLineIndex = hoveredLineIndex = -1;
    drawAllLines();
}

function showLineContextMenu(e, lineIndex) {
    e.preventDefault();
    
    document.getElementById('lineContextMenu')?.remove();
    
    const menu = document.createElement('div');
    menu.id = 'lineContextMenu';
    menu.style.cssText = `
        position: fixed; top: ${e.clientY}px; left: ${e.clientX}px;
        background: rgba(33, 38, 47, 0.98); border: 1px solid rgba(255, 255, 255, 0.3);
        border-radius: 8px; padding: 8px 0; z-index: 10000; min-width: 160px;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5); backdrop-filter: blur(10px);
    `;
    
    menu.innerHTML = `
        <div style="padding:8px 16px; color:rgba(255,255,255,0.7); font-size:12px; border-bottom:1px solid rgba(255,255,255,0.1); margin-bottom:4px">
            Линия ${lineIndex + 1} из ${allLines.length}
        </div>
        <div class="context-menu-item" style="padding:8px 16px; color:white; cursor:pointer; font-size:14px; transition:background 0.2s"
             onclick="deleteSelectedLine(); document.getElementById('lineContextMenu').remove()">
            Удалить линию
        </div>
        <div class="context-menu-item" style="padding:8px 16px; color:white; cursor:pointer; font-size:14px; transition:background 0.2s"
             onclick="deleteAllLines(); document.getElementById('lineContextMenu').remove()">
            Удалить все линии
        </div>
        <div style="height:1px; background:rgba(255,255,255,0.2); margin:4px 0"></div>
        <div class="context-menu-item" style="padding:8px 16px; color:rgba(255,255,255,0.7); cursor:pointer; font-size:14px; transition:background 0.2s"
             onclick="document.getElementById('lineContextMenu').remove()">
            ✕ Закрыть
        </div>
    `;
    
    document.body.appendChild(menu);
    
    setTimeout(() => {
        const closeMenu = (event) => {
            if (!menu.contains(event.target)) {
                menu.remove();
                document.removeEventListener('click', closeMenu);
            }
        };
        document.addEventListener('click', closeMenu);
    }, 100);
    
    document.addEventListener('keydown', function closeOnEscape(event) {
        if (event.key === 'Escape') {
            menu.remove();
            document.removeEventListener('keydown', closeOnEscape);
        }
    });
}

// ====== КООРДИНАТЫ ======
function getImageCoordinates(e) {
    if (!currentImage) return { originalX:0, originalY:0, displayX:0, displayY:0 };
    
    const photoFrame = document.querySelector('.photo-frame');
    const rect = photoFrame.getBoundingClientRect();
    const clientX = e.clientX || (e.touches?.[0]?.clientX);
    const clientY = e.clientY || (e.touches?.[0]?.clientY);
    
    if (!clientX || !clientY) return { originalX:0, originalY:0, displayX:0, displayY:0 };
    
    const frameX = clientX - rect.left;
    const frameY = clientY - rect.top;
    const frameWidth = photoFrame.clientWidth;
    const frameHeight = photoFrame.clientHeight;
    
    const imageOffsetX = (frameWidth - currentImage.displayWidth) / 2;
    const imageOffsetY = (frameHeight - currentImage.displayHeight) / 2;
    const displayX = (frameX - imageOffsetX);
    const displayY = (frameY - imageOffsetY);
    const zoomedDisplayX = (displayX - offsetX) / zoomLevel;
    const zoomedDisplayY = (displayY - offsetY) / zoomLevel;
    
    const scaleFactorX = currentImage.width / currentImage.displayWidth;
    const scaleFactorY = currentImage.height / currentImage.displayHeight;
    const originalX = zoomedDisplayX * scaleFactorX;
    const originalY = zoomedDisplayY * scaleFactorY;
    
    const clampedOriginalX = Math.max(0, Math.min(currentImage.width, originalX));
    const clampedOriginalY = Math.max(0, Math.min(currentImage.height, originalY));
    const finalDisplayX = clampedOriginalX / scaleFactorX;
    const finalDisplayY = clampedOriginalY / scaleFactorY;
    
    return { 
        originalX: clampedOriginalX, originalY: clampedOriginalY,
        displayX: finalDisplayX, displayY: finalDisplayY
    };
}

// ====== КОРРЕКЦИЯ ИЗОБРАЖЕНИЯ ======
function applyImageCorrection(brightness, contrast) {
    if (!originalImageData || !currentImage) return;
    
    const canvas = document.createElement('canvas');
    canvas.width = originalImageData.width;
    canvas.height = originalImageData.height;
    const ctx = canvas.getContext('2d');
    
    const imageData = new ImageData(
        new Uint8ClampedArray(originalImageData.data),
        originalImageData.width,
        originalImageData.height
    );
    const data = imageData.data;
    
    if (brightness !== 0) {
        const brightnessFactor = 255 * (brightness / 100);
        for (let i = 0; i < data.length; i += 4) {
            data[i] = Math.max(0, Math.min(255, data[i] + brightnessFactor));
            data[i+1] = Math.max(0, Math.min(255, data[i+1] + brightnessFactor));
            data[i+2] = Math.max(0, Math.min(255, data[i+2] + brightnessFactor));
        }
    }
    
    if (contrast !== 0) {
        const contrastNormalized = contrast / 100;
        const factor = (259 * (contrastNormalized * 255 + 255)) / (255 * (259 - contrastNormalized * 255));
        for (let i = 0; i < data.length; i += 4) {
            data[i] = Math.max(0, Math.min(255, factor * (data[i] - 128) + 128));
            data[i+1] = Math.max(0, Math.min(255, factor * (data[i+1] - 128) + 128));
            data[i+2] = Math.max(0, Math.min(255, factor * (data[i+2] - 128) + 128));
        }
    }
    
    ctx.putImageData(imageData, 0, 0);
    const newDataUrl = canvas.toDataURL('image/png');
    elements.previewImage.src = newDataUrl;
    currentImage.dataUrl = newDataUrl;
}

function showBrightnessControls() {
    if (!currentImage) return;
    
    document.getElementById('brightnessControlPanel')?.remove();
    
    const panel = document.createElement('div');
    panel.id = 'brightnessControlPanel';
    panel.style.cssText = `
        position: absolute; top: 20px; left: 50%; transform: translateX(-50%);
        background: rgba(33, 38, 47, 0.95); border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 12px; padding: 20px; z-index: 1000;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5); min-width: 300px; color: white;
    `;
    
    panel.innerHTML = `
        <div style="margin-bottom:20px">
            <h3 style="margin-bottom:15px; color:white; font-size:18px">Коррекция изображения</h3>
        </div>
        <div style="margin-bottom:15px">
            <div style="display:flex; justify-content:space-between; margin-bottom:5px">
                <label style="color:white; font-size:14px">Яркость</label>
                <span id="brightnessValueDisplay" style="color:#4CAF50; font-weight:500; font-size:14px">${currentBrightness}%</span>
            </div>
            <input type="range" id="brightnessSlider" min="-100" max="100" value="${currentBrightness}" 
                style="width:100%; height:8px; background:rgba(255,255,255,0.1); border-radius:4px; outline:none">
        </div>
        <div style="margin-bottom:20px">
            <div style="display:flex; justify-content:space-between; margin-bottom:5px">
                <label style="color:white; font-size:14px">Контрастность</label>
                <span id="contrastValueDisplay" style="color:#2196F3; font-weight:500; font-size:14px">${currentContrast}%</span>
            </div>
            <input type="range" id="contrastSlider" min="-100" max="100" value="${currentContrast}" 
                style="width:100%; height:8px; background:rgba(255,255,255,0.1); border-radius:4px; outline:none">
        </div>
        <div style="display:flex; gap:10px">
            <button id="resetBtn" style="flex:1; padding:10px; background:rgba(255,255,255,0.1);
                border:1px solid rgba(255,255,255,0.2); border-radius:6px; color:white;
                font-size:14px; cursor:pointer">Сбросить</button>
            <button id="closeBtn" style="padding:10px 15px; background:rgba(244,67,54,0.2);
                border:1px solid rgba(244,67,54,0.3); border-radius:6px; color:white;
                font-size:14px; cursor:pointer">✕</button>
        </div>
    `;
    
    document.querySelector('.content-left').appendChild(panel);
    
    const brightnessSlider = document.getElementById('brightnessSlider');
    const contrastSlider = document.getElementById('contrastSlider');
    const resetBtn = document.getElementById('resetBtn');
    const closeBtn = document.getElementById('closeBtn');
    
    brightnessSlider.oninput = () => document.getElementById('brightnessValueDisplay').textContent = brightnessSlider.value + '%';
    contrastSlider.oninput = () => document.getElementById('contrastValueDisplay').textContent = contrastSlider.value + '%';
    
    brightnessSlider.onmouseup = () => {
        currentBrightness = parseInt(brightnessSlider.value);
        applyImageCorrection(currentBrightness, currentContrast);
    };
    
    contrastSlider.onmouseup = () => {
        currentContrast = parseInt(contrastSlider.value);
        applyImageCorrection(currentBrightness, currentContrast);
    };
    
    resetBtn.onclick = () => {
        currentBrightness = currentContrast = 0;
        brightnessSlider.value = contrastSlider.value = 0;
        document.getElementById('brightnessValueDisplay').textContent = '0%';
        document.getElementById('contrastValueDisplay').textContent = '0%';
        elements.previewImage.src = currentImage.originalSrc;
        currentImage.dataUrl = currentImage.originalSrc;
    };
    
    closeBtn.onclick = () => panel.remove();
}

// ====== СОБЫТИЯ ======
function initEvents() {
    elements.uploadImageBtn.addEventListener('click', () => elements.fileInput.click()); 
    
    elements.fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) handleImageUpload(file);
    });
    
    elements.dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        elements.dropZone.classList.add('drag-over');
    });
    
    elements.dropZone.addEventListener('dragleave', () => {
        elements.dropZone.classList.remove('drag-over');
    });
    
    elements.dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        elements.dropZone.classList.remove('drag-over');
        const files = e.dataTransfer.files;
        if (files.length > 0) handleImageUpload(files[0]);
    });
    
    elements.brightnessBtn.addEventListener('click', () => {
        if (!currentImage) return;
        disableAllModes();
        showBrightnessControls();
    });
    
    elements.lineBtn.addEventListener('click', toggleLineDrawing);
    if (elements.selectLineBtn) elements.selectLineBtn.addEventListener('click', toggleLineSelection);
    
    // if (elements.seamBtn) {
        elements.seamBtn.addEventListener('click', () => {
            if (!currentImage) return;
            disableAllModes();
            find_shov();
        });
    // }
    
    document.getElementById('saveBtn').addEventListener('click', () => {
        if (!currentImage) return;
        
        const canvas = document.createElement('canvas');
        canvas.width = currentImage.width;
        canvas.height = currentImage.height;
        const ctx = canvas.getContext('2d');
        
        const img = new Image();
        img.onload = function() {
            ctx.drawImage(img, 0, 0);
            
            const scaleFactorX = currentImage.width / currentImage.displayWidth;
            const scaleFactorY = currentImage.height / currentImage.displayHeight;
            const scaleFactor = Math.max(scaleFactorX, scaleFactorY);
            
            ctx.strokeStyle = LINE_COLOR;
            ctx.lineWidth = LINE_WIDTH * scaleFactor;
            ctx.lineCap = 'round';
            
            allLines.forEach(line => {
                ctx.beginPath();
                ctx.moveTo(line.start.originalX, line.start.originalY);
                ctx.lineTo(line.end.originalX, line.end.originalY);
                ctx.stroke();
            });
            
            const link = document.createElement('a');
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            link.download = `annotated_${timestamp}_${currentImage.name}`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        img.src = currentImage.dataUrl;
    });
    
    document.getElementById('deleteBtn').addEventListener('click', resetImage);
    
    document.addEventListener('keydown', (e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && isSelectingLine && selectedLineIndex !== -1) {
            e.preventDefault();
            deleteSelectedLine();
        } else if (e.key === 'Escape') {
            if (isDrawingLine) toggleLineDrawing();
            else if (isSelectingLine) toggleLineSelection();
        }
    });
}

function disableAllModes() {
    if (isDrawingLine) disableDrawingMode();
    if (isSelectingLine) disableSelectionMode();
    
    if (lineCanvas) lineCanvas.style.cursor = 'default';
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) photoFrame.style.cursor = 'default';
    
    drawAllLines();
}

function resetImage() {
    if (!elements.previewImage) return;
    
    elements.previewImage.src = '';
    elements.previewImage.style.display = 'none';
    elements.previewImage.style.transform = 'none';
    elements.previewImage.style.width = elements.previewImage.style.height = '';
    elements.placeholder.style.display = 'block';
    elements.actionButtons.style.display = 'none';
    elements.fileInput.value = '';
    
    const photoFrame = document.querySelector('.photo-frame');
    if (photoFrame) {
        photoFrame.style.width = photoFrame.style.height = '';
        photoFrame.style.minHeight = '500px';
        photoFrame.style.margin = '0';
    }
    
    document.getElementById('lineCanvas')?.remove();
    document.getElementById('lineContextMenu')?.remove();
    document.getElementById('brightnessControlPanel')?.remove();
    
    lineCanvas = lineCtx = currentImage = originalImageData = null;
    currentBrightness = currentContrast = 0;
    isDrawingLine = isSelectingLine = isDragging = false;
    lineStartPoint = currentLine = null;
    allLines = [];
    selectedLineIndex = hoveredLineIndex = -1;
    
    if (elements.lineBtn) {
        elements.lineBtn.classList.remove('active');
        elements.lineBtn.textContent = 'Построить линию';
    }
    
    if (elements.selectLineBtn) {
        elements.selectLineBtn.classList.remove('active');
        elements.selectLineBtn.textContent = 'Выбрать линию';
    }
    
    resetView();
}

// ====== ИНИЦИАЛИЗАЦИЯ ======
function init() {
    const zoomContainer = document.querySelector('.zoom-controls-container');
    if (zoomContainer) {
        zoomContainer.innerHTML = `
            <div class="zoom-controls">
                <button class="zoom-btn zoom-out">−</button>
                <div class="zoom-info" id="zoomInfo">100%</div>
                <button class="zoom-btn zoom-in">+</button>
                <button class="zoom-btn zoom-reset" title="Сбросить зум">⟳</button>
            </div>
        `;
        
        const zoomOut = zoomContainer.querySelector('.zoom-out');
        const zoomIn = zoomContainer.querySelector('.zoom-in');
        const zoomReset = zoomContainer.querySelector('.zoom-reset');
        
        zoomOut.addEventListener('click', () => {
            if (!currentImage) return;
            const newZoom = zoomLevel - 0.1;
            if (newZoom < MIN_ZOOM) {
                if (Math.abs(zoomLevel - MIN_ZOOM) < 0.01) return;
                zoomLevel = MIN_ZOOM;
            } else {
                zoomLevel = newZoom;
            }
            updateImageTransform();
            updateZoomInfo();
        });
        
        zoomIn.addEventListener('click', () => {
            if (!currentImage) return;
            zoomLevel = Math.min(MAX_ZOOM, zoomLevel + 0.1);
            updateImageTransform();
            updateZoomInfo();
        });
        
        zoomReset.addEventListener('click', () => {
            if (!currentImage || Math.abs(zoomLevel - 1) < 0.01) return;
            resetView();
        });
    }
    
    initEvents();
}

document.addEventListener('DOMContentLoaded', init);








async function find_shov() {
    if (!currentImage) {
        alert('Пожалуйста, загрузите изображение');
        return;
    }
    
    // Отключаем все режимы
    disableAllModes();

    try {
        // Создаем изображение для отправки
        const img = new Image();
        img.crossOrigin = 'anonymous';
        
        // Ждем загрузки изображения
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = currentImage.dataUrl;
        });
        
        // Создаем canvas с оригинальными размерами
        const canvas = document.createElement('canvas');
        canvas.width = currentImage.width;
        canvas.height = currentImage.height;
        const ctx = canvas.getContext('2d');
        
        // Рисуем изображение
        ctx.drawImage(img, 0, 0);
        
        // Добавляем линии на изображение (если они есть)
        if (allLines.length > 0) {
            const scaleFactorX = currentImage.width / currentImage.displayWidth;
            const scaleFactorY = currentImage.height / currentImage.displayHeight;
            const scaleFactor = Math.max(scaleFactorX, scaleFactorY);
            
            ctx.strokeStyle = LINE_COLOR;
            ctx.lineWidth = LINE_WIDTH * scaleFactor;
            ctx.lineCap = 'round';
            
            allLines.forEach(line => {
                ctx.beginPath();
                ctx.moveTo(line.start.originalX, line.start.originalY);
                ctx.lineTo(line.end.originalX, line.end.originalY);
                ctx.stroke();
            });
        }
        
        // Конвертируем в Blob
        const blob = await new Promise(resolve => {
            canvas.toBlob(resolve, 'image/png', 1.0);
        });
        
        // Создаем FormData для отправки
        const formData = new FormData();
        formData.append('image', blob, 'shov_image.png');
        
        // Адрес запроса
        const url = 'http://localhost:8000/find_shov';
        // POST-запрос
        const response = await fetch(url, {
            method: 'POST',
            body: formData
        });
        if (!response.ok) { throw new Error(`Ошибка сервера: ${response.status}`); }
        // JSON ответ от сервера
        const result = await response.json();
        coord = result.coordinates
        
        // Функция добавления линии
        function addLineNow(x1, y1, x2, y2) {
            const line = {
                start: {originalX: x1, originalY: y1, displayX: x1, displayY: y1},
                end: {originalX: x2, originalY: y2, displayX: x2, displayY: y2}
            };
            allLines.push(line);
            drawAllLines();
        }
        // высота окна для просмотра изображения
        let viewerHeight = document.querySelector('.photo-frame').clientHeight;
        // коэффициент
        koeff = viewerHeight / coord[7]
        addLineNow(0, coord[0]*koeff, coord[6]*koeff, coord[1]*koeff)
        addLineNow(0, coord[2]*koeff, coord[6]*koeff, coord[3]*koeff)
        addLineNow(0, coord[4]*koeff, coord[6]*koeff, coord[5]*koeff)
        
    } catch (error) {
        console.error('Ошибка при сохранении изображения:', error);
    }
}
