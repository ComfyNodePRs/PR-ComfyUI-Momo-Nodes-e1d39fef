import { app } from "../../scripts/app.js";

// ─────────────────────────────────────────────
// RGB Mask Editor v4
// ─────────────────────────────────────────────

function el(tag, opts, children) {
    const e = document.createElement(tag);
    if (opts) {
        if (opts.style && typeof opts.style === "object") Object.assign(e.style, opts.style);
        if (opts.textContent !== undefined) e.textContent = opts.textContent;
        if (opts.type) e.type = opts.type;
        if (opts.value !== undefined) e.value = opts.value;
        if (opts.min !== undefined) e.min = opts.min;
        if (opts.max !== undefined) e.max = opts.max;
        if (opts.step !== undefined) e.step = opts.step;
        if (opts.selected) e.selected = true;
        if (opts.title) e.title = opts.title;
    }
    if (children) for (const c of (Array.isArray(children) ? children : [children])) {
        if (typeof c === "string") e.appendChild(document.createTextNode(c));
        else if (c) e.appendChild(c);
    }
    return e;
}

// ── Shape path generators (returns array of [x,y] points, 0-1 relative to bounding box) ──
const SHAPE_PATHS = {
    triangle: () => [[0.5, 0], [1, 1], [0, 1]],
    diamond: () => [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
    pentagon: () => polygon(5),
    hexagon: () => polygon(6),
    star: () => star(5, 0.38),
    arrow_right: () => [[0, 0.25], [0.65, 0.25], [0.65, 0], [1, 0.5], [0.65, 1], [0.65, 0.75], [0, 0.75]],
    cross: () => {
        const a = 0.3, b = 0.7;
        return [[a,0],[b,0],[b,a],[1,a],[1,b],[b,b],[b,1],[a,1],[a,b],[0,b],[0,a],[a,a]];
    },
};

function polygon(n) {
    const pts = [];
    for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n - Math.PI / 2;
        pts.push([0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]);
    }
    return pts;
}

function star(points, innerR) {
    const pts = [];
    for (let i = 0; i < points * 2; i++) {
        const a = (Math.PI * 2 * i) / (points * 2) - Math.PI / 2;
        const r = i % 2 === 0 ? 0.5 : innerR;
        pts.push([0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
    }
    return pts;
}

const ALL_SHAPES = ["rectangle", "ellipse", "triangle", "diamond", "pentagon", "hexagon", "star", "arrow_right", "cross"];

// ── Rotation cursor (SVG data URL) ──
const ROTATE_CURSOR = (() => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6"/><path d="M21.34 13.72A9 9 0 1 1 18.57 5.16L21.5 8"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, pointer`;
})();

// ════════════════════════════════════════════
//  EDITOR DIALOG
// ════════════════════════════════════════════

class RGBMaskEditorDialog {
    constructor() {
        this.shapes = [];
        this.selectedShape = null;
        this.canvasWidth = 1024;
        this.canvasHeight = 1024;
        this.bgColor = "#FF0000";
        this.onSave = null;
        this.zIndexCounter = 1;
        this.history = [];
        this.historyIndex = -1;
        this.element = null;
        this.mode = "select";
        this.drawShapeType = "rectangle";
        this.dragging = false;
        this.dragType = null; // "move"|"resize-xx"|"rotate"|"create"
        this.dragStartCanvas = { x: 0, y: 0 };
        this.shapeSnapshot = null;
        this.creatingShape = null;
        this._keyHandler = null;
        this._propInputs = {};
    }

    show(currentData, canvasW, canvasH, bgColor, onSave) {
        this.canvasWidth = canvasW;
        this.canvasHeight = canvasH;
        this.bgColor = bgColor;
        this.onSave = onSave;
        this.mode = "select";
        this.dragging = false;
        this.creatingShape = null;

        try { this.shapes = JSON.parse(currentData); if (!Array.isArray(this.shapes)) this.shapes = []; } catch { this.shapes = []; }
        // Ensure all shapes have rotation
        for (const s of this.shapes) if (s.rotation === undefined) s.rotation = 0;

        this.selectedShape = null;
        this.zIndexCounter = this.shapes.reduce((m, s) => Math.max(m, s.z_index || 0), 0) + 1;
        this.history = [JSON.stringify(this.shapes)];
        this.historyIndex = 0;
        this._build();
    }

    // ════════════ BUILD ════════════

    _build() {
        if (this.element) this.element.remove();

        const overlay = el("div", { style: { position: "fixed", top: "0", left: "0", right: "0", bottom: "0", backgroundColor: "rgba(0,0,0,0.75)", zIndex: "10000", display: "flex", alignItems: "center", justifyContent: "center" } });
        overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) this._close(); });

        const box = el("div", { style: { background: "#1e1e2e", borderRadius: "10px", maxWidth: "95vw", maxHeight: "95vh", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 20px 60px rgba(0,0,0,0.6)", color: "#cdd6f4", fontFamily: "system-ui, sans-serif", fontSize: "13px" } });

        box.appendChild(this._buildHeader());
        const body = el("div", { style: { display: "flex", flex: "1", overflow: "hidden", minHeight: "0" } });
        body.appendChild(this._buildSidebar());
        body.appendChild(this._buildCanvasArea());
        box.appendChild(body);
        box.appendChild(this._buildFooter());
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        this.element = overlay;

        this._initCanvas();
        this._render();
        this._refreshUI();

        this._keyHandler = (e) => this._onKey(e);
        document.addEventListener("keydown", this._keyHandler);
    }

    _buildHeader() {
        const bar = el("div", { style: { padding: "10px 16px", background: "#181825", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #313244", flexWrap: "wrap", gap: "6px" } });
        bar.appendChild(el("span", { textContent: "🎨 RGB Mask Editor", style: { fontWeight: "bold", fontSize: "15px", color: "#cba6f7" } }));

        const btns = el("div", { style: { display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" } });

        this._modeSelectBtn = this._mkBtn("⬚ Select", () => this._setMode("select"), "V");
        btns.appendChild(this._modeSelectBtn);

        btns.appendChild(this._sep());

        // Draw mode buttons for each shape
        this._drawBtns = {};
        const drawShapes = [
            ["rectangle", "▭ Rect"],
            ["ellipse", "◯ Ellipse"],
            ["triangle", "△ Tri"],
            ["diamond", "◇ Diamond"],
            ["pentagon", "⬠ Penta"],
            ["hexagon", "⬡ Hex"],
            ["star", "★ Star"],
            ["arrow_right", "➤ Arrow"],
            ["cross", "✚ Cross"],
        ];
        for (const [type, label] of drawShapes) {
            const b = this._mkBtn(label, () => { this.drawShapeType = type; this._setMode("draw"); }, "", true);
            this._drawBtns[type] = b;
            btns.appendChild(b);
        }

        btns.appendChild(this._sep());
        btns.appendChild(this._mkBtn("↩ Undo", () => this._undo()));
        btns.appendChild(this._mkBtn("↪ Redo", () => this._redo()));
        btns.appendChild(this._sep());
        const closeBtn = this._mkBtn("✕", () => this._close());
        closeBtn.style.background = "#f38ba8"; closeBtn.style.color = "#1e1e2e";
        btns.appendChild(closeBtn);

        bar.appendChild(btns);
        return bar;
    }

    _buildSidebar() {
        const sb = el("div", { style: { width: "250px", background: "#181825", padding: "12px", display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", borderRight: "1px solid #313244", flexShrink: "0" } });

        sb.appendChild(this._label("New Shape Color"));
        this._drawColorInput = el("input", { type: "color", value: "#00FF00", style: { width: "100%", height: "30px", border: "none", cursor: "pointer", borderRadius: "4px", padding: "0" } });
        sb.appendChild(this._drawColorInput);

        sb.appendChild(this._hr());
        sb.appendChild(this._label("Selected Shape"));
        this.propsPanel = el("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } });
        sb.appendChild(this.propsPanel);

        sb.appendChild(this._hr());
        sb.appendChild(this._label("Layers"));
        this.layersList = el("div", { style: { display: "flex", flexDirection: "column", gap: "3px", flex: "1", overflowY: "auto" } });
        sb.appendChild(this.layersList);

        return sb;
    }

    _buildCanvasArea() {
        const wrap = el("div", { style: { flex: "1", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", background: "#11111b", overflow: "auto", minWidth: "0", position: "relative", flexDirection: "column", gap: "8px" } });
        this.canvas = el("canvas", { style: { border: "2px solid #313244", cursor: "crosshair" } });
        this.statusBar = el("div", { style: { padding: "4px 12px", background: "rgba(0,0,0,0.5)", borderRadius: "4px", fontSize: "11px", color: "#a6adc8", display: "flex", gap: "16px" } });
        this._statusText = el("span", { textContent: "Mode: Select" });
        this._coordsText = el("span", { textContent: "" });
        this.statusBar.appendChild(this._statusText);
        this.statusBar.appendChild(this._coordsText);
        wrap.appendChild(this.canvas);
        wrap.appendChild(this.statusBar);
        return wrap;
    }

    _buildFooter() {
        const ft = el("div", { style: { padding: "10px 16px", background: "#181825", display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid #313244" } });
        ft.appendChild(el("span", { textContent: "Draw: click+drag • Move: drag shape • Resize: corners • Rotate: outside corners", style: { fontSize: "11px", color: "#585b70" } }));
        const saveBtn = this._mkBtn("💾 Apply & Close", () => this._save());
        saveBtn.style.background = "#a6e3a1"; saveBtn.style.color = "#1e1e2e"; saveBtn.style.fontWeight = "bold";
        ft.appendChild(saveBtn);
        return ft;
    }

    // ════════════ CANVAS ════════════

    _initCanvas() {
        const maxW = Math.min(800, window.innerWidth * 0.5);
        const maxH = window.innerHeight * 0.68;
        const aspect = this.canvasWidth / this.canvasHeight;
        let dw, dh;
        if (maxW / aspect <= maxH) { dw = maxW; dh = maxW / aspect; } else { dh = maxH; dw = maxH * aspect; }
        this.canvas.width = this.canvasWidth;
        this.canvas.height = this.canvasHeight;
        this.canvas.style.width = Math.round(dw) + "px";
        this.canvas.style.height = Math.round(dh) + "px";
        this.ctx = this.canvas.getContext("2d");

        this.canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); this.canvas.setPointerCapture(e.pointerId); this._onDown(e); });
        this.canvas.addEventListener("pointermove", (e) => { e.preventDefault(); this._onMove(e); });
        this.canvas.addEventListener("pointerup", (e) => { e.preventDefault(); this._onUp(e); });
        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    }

    _px(e) {
        const r = this.canvas.getBoundingClientRect();
        return { x: (e.clientX - r.left) * (this.canvasWidth / r.width), y: (e.clientY - r.top) * (this.canvasHeight / r.height) };
    }

    // ════════════ POINTER ════════════

    _onDown(e) {
        const p = this._px(e);
        const H = 16, RH = 28; // handle size, rotation zone outer distance

        // ── DRAW MODE ──
        if (this.mode === "draw") {
            const fx = p.x / this.canvasWidth, fy = p.y / this.canvasHeight;
            const shape = {
                type: this.drawShapeType,
                color: this._drawColorInput.value,
                x: fx, y: fy, w: 0.001, h: 0.001,
                opacity: 1.0, rotation: 0, z_index: this.zIndexCounter++,
            };
            this.shapes.push(shape);
            this.selectedShape = shape;
            this.creatingShape = shape;
            this.dragging = true;
            this.dragType = "create";
            this.dragStartCanvas = { ...p };
            this._refreshUI();
            return;
        }

        // ── SELECT MODE ──
        if (this.selectedShape) {
            // Check rotation zone (outside corners)
            const rz = this._hitRotateZone(this.selectedShape, p, H, RH);
            if (rz) {
                this.dragging = true;
                this.dragType = "rotate";
                this.dragStartCanvas = { ...p };
                this.shapeSnapshot = { rotation: this.selectedShape.rotation || 0 };
                // Store center for angle calculation
                this._rotCenter = {
                    x: (this.selectedShape.x + this.selectedShape.w / 2) * this.canvasWidth,
                    y: (this.selectedShape.y + this.selectedShape.h / 2) * this.canvasHeight,
                };
                this._rotStartAngle = Math.atan2(p.y - this._rotCenter.y, p.x - this._rotCenter.x);
                return;
            }

            // Check resize handles
            const hh = this._hitHandle(this.selectedShape, p, H);
            if (hh) {
                this.dragging = true;
                this.dragType = hh;
                this.dragStartCanvas = { ...p };
                this.shapeSnapshot = this._snap(this.selectedShape);
                return;
            }
        }

        // Hit any shape
        const hit = this._hitAny(p);
        if (hit) {
            this.selectedShape = hit;
            this.dragging = true;
            this.dragType = "move";
            this.dragStartCanvas = { ...p };
            this.shapeSnapshot = this._snap(hit);
            this._refreshUI();
            this._render();
            return;
        }

        this.selectedShape = null;
        this.dragging = false;
        this._refreshUI();
        this._render();
    }

    _onMove(e) {
        const p = this._px(e);
        this._coordsText.textContent = Math.round(p.x) + ", " + Math.round(p.y);

        if (!this.dragging) { this._cursor(p); return; }

        const dx = (p.x - this.dragStartCanvas.x) / this.canvasWidth;
        const dy = (p.y - this.dragStartCanvas.y) / this.canvasHeight;

        if (this.dragType === "create" && this.creatingShape) {
            const sx = this.dragStartCanvas.x / this.canvasWidth;
            const sy = this.dragStartCanvas.y / this.canvasHeight;
            const ex = p.x / this.canvasWidth, ey = p.y / this.canvasHeight;
            this.creatingShape.x = Math.min(sx, ex);
            this.creatingShape.y = Math.min(sy, ey);
            this.creatingShape.w = Math.abs(ex - sx);
            this.creatingShape.h = Math.abs(ey - sy);
        } else if (this.dragType === "move") {
            this.selectedShape.x = this.shapeSnapshot.x + dx;
            this.selectedShape.y = this.shapeSnapshot.y + dy;
        } else if (this.dragType === "rotate") {
            const angle = Math.atan2(p.y - this._rotCenter.y, p.x - this._rotCenter.x);
            let delta = angle - this._rotStartAngle;
            // Snap to 15° increments when holding shift
            let newRot = this.shapeSnapshot.rotation + delta;
            if (e.shiftKey) newRot = Math.round(newRot / (Math.PI / 12)) * (Math.PI / 12);
            this.selectedShape.rotation = newRot;
        } else {
            this._resize(dx, dy);
        }

        this._render();
        this._updatePropValues();
    }

    _onUp(e) {
        if (this.dragging) {
            if (this.dragType === "create" && this.creatingShape) {
                if (this.creatingShape.w < 0.003 && this.creatingShape.h < 0.003) {
                    this.shapes = this.shapes.filter(s => s !== this.creatingShape);
                    this.selectedShape = null;
                }
                this.creatingShape = null;
            }
            this._pushHistory();
            this._refreshUI();
        }
        this.dragging = false;
        this.dragType = null;
        this._render();
    }

    _onKey(e) {
        const t = document.activeElement?.tagName;
        if (t === "INPUT" || t === "SELECT" || t === "TEXTAREA") return;
        if ((e.key === "Delete" || e.key === "Backspace") && this.selectedShape) {
            this.shapes = this.shapes.filter(s => s !== this.selectedShape);
            this.selectedShape = null;
            this._pushHistory(); this._refreshUI(); this._render(); e.preventDefault();
        }
        if (e.ctrlKey && e.key === "z") { this._undo(); e.preventDefault(); }
        if (e.ctrlKey && e.key === "y") { this._redo(); e.preventDefault(); }
        if (e.ctrlKey && e.key === "d" && this.selectedShape) { this._duplicate(); e.preventDefault(); }
        if (e.key === "v" || e.key === "V") this._setMode("select");
        if (e.key === "Escape") this._close();
    }

    // ════════════ HIT TESTING ════════════

    _hitAny(p) {
        const sorted = [...this.shapes].sort((a, b) => (b.z_index || 0) - (a.z_index || 0));
        for (const s of sorted) if (this._hitShape(s, p)) return s;
        return null;
    }

    _hitShape(s, p) {
        // Transform point into shape's local unrotated space
        const lp = this._toLocal(s, p);
        const sw = s.w * this.canvasWidth, sh = s.h * this.canvasHeight;

        if (s.type === "ellipse") {
            const rx = sw / 2, ry = sh / 2;
            if (rx < 1 || ry < 1) return false;
            return (lp.x * lp.x) / (rx * rx) + (lp.y * lp.y) / (ry * ry) <= 1;
        }
        // For all polygon-based shapes, check bounding box (good enough for selection)
        return lp.x >= -sw / 2 && lp.x <= sw / 2 && lp.y >= -sh / 2 && lp.y <= sh / 2;
    }

    /** Get point in shape's local coordinate system (centered, unrotated) */
    _toLocal(s, p) {
        const cx = (s.x + s.w / 2) * this.canvasWidth;
        const cy = (s.y + s.h / 2) * this.canvasHeight;
        const rot = -(s.rotation || 0);
        const dx = p.x - cx, dy = p.y - cy;
        return {
            x: dx * Math.cos(rot) - dy * Math.sin(rot),
            y: dx * Math.sin(rot) + dy * Math.cos(rot),
        };
    }

    _hitHandle(s, p, sz) {
        const lp = this._toLocal(s, p);
        const hw = s.w * this.canvasWidth / 2, hh = s.h * this.canvasHeight / 2;
        const corners = { "resize-tl": [-hw, -hh], "resize-tr": [hw, -hh], "resize-bl": [-hw, hh], "resize-br": [hw, hh] };
        for (const [n, [cx, cy]] of Object.entries(corners)) {
            if (Math.abs(lp.x - cx) < sz && Math.abs(lp.y - cy) < sz) return n;
        }
        return null;
    }

    _hitRotateZone(s, p, innerDist, outerDist) {
        const lp = this._toLocal(s, p);
        const hw = s.w * this.canvasWidth / 2, hh = s.h * this.canvasHeight / 2;
        const corners = [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]];
        for (const [cx, cy] of corners) {
            const d = Math.sqrt((lp.x - cx) ** 2 + (lp.y - cy) ** 2);
            if (d >= innerDist && d <= outerDist) return true;
        }
        return false;
    }

    _snap(s) { return { x: s.x, y: s.y, w: s.w, h: s.h, rotation: s.rotation || 0 }; }

    _resize(dx, dy) {
        const s = this.selectedShape, sn = this.shapeSnapshot;
        if (!s || !sn) return;
        if (this.dragType === "resize-br") { s.w = Math.max(0.005, sn.w + dx); s.h = Math.max(0.005, sn.h + dy); }
        else if (this.dragType === "resize-bl") { s.x = sn.x + dx; s.w = Math.max(0.005, sn.w - dx); s.h = Math.max(0.005, sn.h + dy); }
        else if (this.dragType === "resize-tr") { s.y = sn.y + dy; s.w = Math.max(0.005, sn.w + dx); s.h = Math.max(0.005, sn.h - dy); }
        else if (this.dragType === "resize-tl") { s.x = sn.x + dx; s.y = sn.y + dy; s.w = Math.max(0.005, sn.w - dx); s.h = Math.max(0.005, sn.h - dy); }
    }

    _cursor(p) {
        if (this.mode !== "select") { this.canvas.style.cursor = "crosshair"; return; }
        if (this.selectedShape) {
            if (this._hitRotateZone(this.selectedShape, p, 16, 28)) { this.canvas.style.cursor = ROTATE_CURSOR; return; }
            const h = this._hitHandle(this.selectedShape, p, 16);
            if (h === "resize-tl" || h === "resize-br") { this.canvas.style.cursor = "nwse-resize"; return; }
            if (h === "resize-tr" || h === "resize-bl") { this.canvas.style.cursor = "nesw-resize"; return; }
            if (this._hitShape(this.selectedShape, p)) { this.canvas.style.cursor = "move"; return; }
        }
        if (this._hitAny(p)) { this.canvas.style.cursor = "pointer"; return; }
        this.canvas.style.cursor = "default";
    }

    // ════════════ RENDERING ════════════

    _render() {
        const ctx = this.ctx; if (!ctx) return;
        const W = this.canvasWidth, H = this.canvasHeight;

        ctx.fillStyle = this.bgColor;
        ctx.fillRect(0, 0, W, H);

        const sorted = [...this.shapes].sort((a, b) => (a.z_index || 0) - (b.z_index || 0));
        for (const s of sorted) {
            const sx = s.x * W, sy = s.y * H, sw = s.w * W, sh = s.h * H;
            const cx = sx + sw / 2, cy = sy + sh / 2;
            const rot = s.rotation || 0;

            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rot);
            ctx.globalAlpha = s.opacity ?? 1;
            ctx.fillStyle = s.color;

            this._drawShapePath(ctx, s.type, sw, sh);
            ctx.fill();
            ctx.restore();

            // Selection overlay
            if (s === this.selectedShape) {
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(rot);

                // Dashed outline
                ctx.strokeStyle = "#fff";
                ctx.lineWidth = 2;
                ctx.setLineDash([8, 4]);
                ctx.strokeRect(-sw / 2, -sh / 2, sw, sh);
                ctx.setLineDash([]);

                // Corner handles
                for (const [hx, hy] of [[-sw / 2, -sh / 2], [sw / 2, -sh / 2], [-sw / 2, sh / 2], [sw / 2, sh / 2]]) {
                    ctx.fillStyle = "#cba6f7";
                    ctx.strokeStyle = "#fff";
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.arc(hx, hy, 6, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                }

                // Rotation indicator arcs near corners
                ctx.strokeStyle = "rgba(203,166,247,0.5)";
                ctx.lineWidth = 1.5;
                for (const [hx, hy] of [[-sw / 2, -sh / 2], [sw / 2, -sh / 2], [-sw / 2, sh / 2], [sw / 2, sh / 2]]) {
                    ctx.beginPath();
                    const sa = Math.atan2(hy, hx);
                    ctx.arc(hx, hy, 14, sa - 0.7, sa + 0.7);
                    ctx.stroke();
                }

                ctx.restore();
            }
        }
    }

    _drawShapePath(ctx, type, w, h) {
        const hw = w / 2, hh = h / 2;

        if (type === "rectangle") {
            ctx.beginPath();
            ctx.rect(-hw, -hh, w, h);
        } else if (type === "ellipse") {
            ctx.beginPath();
            ctx.ellipse(0, 0, Math.abs(hw), Math.abs(hh), 0, 0, Math.PI * 2);
        } else if (SHAPE_PATHS[type]) {
            const pts = SHAPE_PATHS[type]();
            ctx.beginPath();
            for (let i = 0; i < pts.length; i++) {
                const px = pts[i][0] * w - hw;
                const py = pts[i][1] * h - hh;
                if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath();
        } else {
            // Fallback rectangle
            ctx.beginPath();
            ctx.rect(-hw, -hh, w, h);
        }
    }

    // ════════════ SIDEBAR ════════════

    _refreshUI() {
        this._refreshModes();
        this._refreshProps();
        this._refreshLayers();
        this._refreshStatus();
    }

    _refreshModes() {
        const a = "#cba6f7", i = "#45475a", ac = "#1e1e2e", ic = "#cdd6f4";
        this._modeSelectBtn.style.background = this.mode === "select" ? a : i;
        this._modeSelectBtn.style.color = this.mode === "select" ? ac : ic;
        for (const [type, btn] of Object.entries(this._drawBtns)) {
            const active = this.mode === "draw" && this.drawShapeType === type;
            btn.style.background = active ? a : i;
            btn.style.color = active ? ac : ic;
        }
    }

    _refreshStatus() {
        const modeName = this.mode === "select" ? "Select (V)" : "Draw " + this.drawShapeType;
        this._statusText.textContent = "Mode: " + modeName + "  |  Shapes: " + this.shapes.length;
    }

    _refreshProps() {
        this.propsPanel.innerHTML = "";
        this._propInputs = {};

        if (!this.selectedShape) {
            this.propsPanel.appendChild(el("span", { textContent: "Click a shape to select", style: { color: "#585b70", fontStyle: "italic", fontSize: "12px" } }));
            return;
        }

        const s = this.selectedShape;

        // Color
        const cInp = el("input", { type: "color", value: s.color, style: { width: "100%", height: "26px", border: "none", cursor: "pointer", borderRadius: "4px", padding: "0" } });
        cInp.addEventListener("input", (e) => { s.color = e.target.value; this._render(); });
        cInp.addEventListener("change", () => this._pushHistory());
        this.propsPanel.appendChild(this._row("Color", cInp));

        // Type
        const sel = el("select", { style: { flex: "1", background: "#313244", color: "#cdd6f4", border: "1px solid #45475a", padding: "3px 6px", borderRadius: "4px", fontSize: "12px" } });
        for (const t of ALL_SHAPES) {
            const o = el("option", { value: t, textContent: t });
            if (s.type === t) o.selected = true;
            sel.appendChild(o);
        }
        sel.addEventListener("change", (e) => { s.type = e.target.value; this._pushHistory(); this._render(); });
        this.propsPanel.appendChild(this._row("Type", sel));

        // Opacity
        const opWrap = el("div", { style: { display: "flex", alignItems: "center", gap: "6px", flex: "1" } });
        const opS = el("input", { type: "range", min: "0", max: "1", step: "0.05", value: String(s.opacity ?? 1), style: { flex: "1" } });
        const opL = el("span", { textContent: Math.round((s.opacity ?? 1) * 100) + "%", style: { fontSize: "11px", minWidth: "30px", textAlign: "right" } });
        opS.addEventListener("input", (e) => { s.opacity = parseFloat(e.target.value); opL.textContent = Math.round(s.opacity * 100) + "%"; this._render(); });
        opS.addEventListener("change", () => this._pushHistory());
        opWrap.appendChild(opS); opWrap.appendChild(opL);
        this.propsPanel.appendChild(this._row("Opacity", opWrap));

        // Rotation (degrees)
        const rotDeg = Math.round((s.rotation || 0) * 180 / Math.PI * 10) / 10;
        const rotInp = this._mkNumInput(rotDeg, -360, 360, 1, (v) => { s.rotation = v * Math.PI / 180; this._render(); });
        this._propInputs.rot = rotInp;
        this.propsPanel.appendChild(this._row("Rot °", rotInp));

        // X, Y, W, H
        const mk = (key, val, min, max) => {
            const inp = this._mkNumInput(val, min, max, 0.5, (v) => { s[key] = v / 100; this._render(); });
            this._propInputs[key] = inp;
            return inp;
        };
        this.propsPanel.appendChild(this._row("X %", mk("x", s.x * 100, -50, 150)));
        this.propsPanel.appendChild(this._row("Y %", mk("y", s.y * 100, -50, 150)));
        this.propsPanel.appendChild(this._row("W %", mk("w", s.w * 100, 0.1, 200)));
        this.propsPanel.appendChild(this._row("H %", mk("h", s.h * 100, 0.1, 200)));

        // Buttons
        const acts = el("div", { style: { display: "flex", gap: "6px", marginTop: "4px" } });
        acts.appendChild(this._mkBtn("📋 Dup", () => this._duplicate()));
        acts.appendChild(this._mkBtn("⟲ Reset rot", () => { s.rotation = 0; this._pushHistory(); this._refreshProps(); this._render(); }));
        const delBtn = this._mkBtn("🗑 Del", () => { this.shapes = this.shapes.filter(sh => sh !== this.selectedShape); this.selectedShape = null; this._pushHistory(); this._refreshUI(); this._render(); });
        delBtn.style.background = "#f38ba8"; delBtn.style.color = "#1e1e2e";
        acts.appendChild(delBtn);
        this.propsPanel.appendChild(acts);
    }

    _updatePropValues() {
        if (!this.selectedShape || !this._propInputs) return;
        const s = this.selectedShape;
        if (this._propInputs.x) this._propInputs.x.value = (s.x * 100).toFixed(1);
        if (this._propInputs.y) this._propInputs.y.value = (s.y * 100).toFixed(1);
        if (this._propInputs.w) this._propInputs.w.value = (s.w * 100).toFixed(1);
        if (this._propInputs.h) this._propInputs.h.value = (s.h * 100).toFixed(1);
        if (this._propInputs.rot) this._propInputs.rot.value = (Math.round((s.rotation || 0) * 180 / Math.PI * 10) / 10).toFixed(1);
    }

    _refreshLayers() {
        this.layersList.innerHTML = "";
        const sorted = [...this.shapes].sort((a, b) => (b.z_index || 0) - (a.z_index || 0));
        for (const s of sorted) {
            const isSel = s === this.selectedShape;
            const row = el("div", { style: { display: "flex", alignItems: "center", gap: "6px", padding: "5px 8px", borderRadius: "6px", cursor: "pointer", background: isSel ? "#45475a" : "transparent", border: isSel ? "1px solid #cba6f7" : "1px solid transparent" } });
            row.appendChild(el("div", { style: { width: "14px", height: "14px", borderRadius: s.type === "ellipse" ? "50%" : "2px", background: s.color, border: "1px solid #585b70", flexShrink: "0" } }));
            row.appendChild(el("span", { textContent: s.type, style: { flex: "1", fontSize: "12px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }));
            const up = this._mkBtn("▲", (ev) => { ev.stopPropagation(); s.z_index = this.zIndexCounter++; this._pushHistory(); this._refreshLayers(); this._render(); }, "", true);
            const dn = this._mkBtn("▼", (ev) => { ev.stopPropagation(); s.z_index = Math.min(...this.shapes.map(sh => sh.z_index || 0)) - 1; this._pushHistory(); this._refreshLayers(); this._render(); }, "", true);
            row.appendChild(up); row.appendChild(dn);
            row.addEventListener("click", () => { this.selectedShape = s; this._refreshUI(); this._render(); });
            this.layersList.appendChild(row);
        }
    }

    // ════════════ ACTIONS ════════════

    _setMode(m) { this.mode = m; if (m === "select") { } else { this.selectedShape = null; this._render(); } this._refreshUI(); }
    _duplicate() { if (!this.selectedShape) return; const d = { ...this.selectedShape, z_index: this.zIndexCounter++, x: this.selectedShape.x + 0.03, y: this.selectedShape.y + 0.03 }; this.shapes.push(d); this.selectedShape = d; this._pushHistory(); this._refreshUI(); this._render(); }
    _pushHistory() { this.history = this.history.slice(0, this.historyIndex + 1); this.history.push(JSON.stringify(this.shapes)); this.historyIndex = this.history.length - 1; }
    _undo() { if (this.historyIndex > 0) { this.historyIndex--; this.shapes = JSON.parse(this.history[this.historyIndex]); this.selectedShape = null; this._refreshUI(); this._render(); } }
    _redo() { if (this.historyIndex < this.history.length - 1) { this.historyIndex++; this.shapes = JSON.parse(this.history[this.historyIndex]); this.selectedShape = null; this._refreshUI(); this._render(); } }

    _save() {
        if (this.onSave) {
            const url = this.canvas.toDataURL("image/png");
            this.onSave(JSON.stringify(this.shapes), url);
        }
        this._close();
    }

    _close() {
        if (this._keyHandler) document.removeEventListener("keydown", this._keyHandler);
        if (this.element) { this.element.remove(); this.element = null; }
    }

    // ════════════ HELPERS ════════════

    _mkBtn(text, onClick, bg, small) {
        const b = el("button", { textContent: text, title: text, style: { padding: small ? "2px 5px" : "5px 10px", background: bg || "#45475a", color: "#cdd6f4", border: "none", borderRadius: "4px", cursor: "pointer", fontSize: small ? "10px" : "12px", whiteSpace: "nowrap", fontWeight: "500" } });
        b.addEventListener("click", onClick);
        b.addEventListener("mouseenter", () => { b.style.filter = "brightness(1.25)"; });
        b.addEventListener("mouseleave", () => { b.style.filter = ""; });
        return b;
    }

    _mkNumInput(value, min, max, step, onChange) {
        const inp = el("input", { type: "number", value: (Math.round(value * 10) / 10).toString(), min: min.toString(), max: max.toString(), step: step.toString(), style: { flex: "1", width: "50px", background: "#313244", color: "#cdd6f4", border: "1px solid #45475a", padding: "3px 6px", borderRadius: "4px", fontSize: "12px" } });
        inp.addEventListener("input", (e) => onChange(parseFloat(e.target.value) || 0));
        inp.addEventListener("change", () => this._pushHistory());
        return inp;
    }

    _row(label, content) {
        const r = el("div", { style: { display: "flex", alignItems: "center", gap: "8px" } });
        r.appendChild(el("label", { textContent: label, style: { fontSize: "11px", width: "50px", flexShrink: "0", color: "#a6adc8" } }));
        r.appendChild(content);
        return r;
    }

    _label(text) { return el("div", { textContent: text, style: { fontSize: "10px", textTransform: "uppercase", color: "#585b70", letterSpacing: "1px", fontWeight: "600" } }); }
    _hr() { return el("hr", { style: { border: "none", borderTop: "1px solid #313244", margin: "2px 0" } }); }
    _sep() { return el("span", { style: { width: "1px", height: "20px", background: "#45475a", display: "inline-block" } }); }
}

// ─────────────────────────────────────────────
// PYTHON NODE: update to support rotation
// ─────────────────────────────────────────────

const editorDialog = new RGBMaskEditorDialog();

app.registerExtension({
    name: "comfy.rgbMaskEditor",

    async beforeRegisterNodeDef(nodeType, nodeData, appRef) {
        if (nodeData.name !== "RGBMaskEditor") return;

        const origCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const res = origCreated ? origCreated.apply(this, arguments) : undefined;
            const node = this;

            requestAnimationFrame(() => {
                const sw = node.widgets?.find(w => w.name === "shapes_json");
                if (sw) { sw.computeSize = () => [0, -4]; sw.draw = function () {}; if (sw.inputEl) sw.inputEl.style.display = "none"; }

                node._rgbPreview = null;
                node._rgbPreviewH = 0;

                const btn = node.addWidget("button", "open_editor", null, function () {
                    const cw = node.widgets?.find(w => w.name === "width")?.value || 1024;
                    const ch = node.widgets?.find(w => w.name === "height")?.value || 1024;
                    const bg = node.widgets?.find(w => w.name === "bg_color")?.value || "#FF0000";
                    const sj = node.widgets?.find(w => w.name === "shapes_json")?.value || "[]";

                    editorDialog.show(sj, cw, ch, bg, (json, previewUrl) => {
                        const sjw = node.widgets?.find(w => w.name === "shapes_json");
                        if (sjw) sjw.value = json;

                        if (previewUrl) {
                            const img = new Image();
                            img.onload = () => {
                                node._rgbPreview = img;
                                // Calculate preview dimensions
                                const pw = node.size[0] - 20;
                                node._rgbPreviewH = pw * (img.height / img.width);
                                // Set node height to fit: current widgets area + preview + margin
                                node.size[1] = 180 + node._rgbPreviewH + 10;
                                node.setDirtyCanvas(true);
                                app.graph.setDirtyCanvas(true, true);
                            };
                            img.src = previewUrl;
                        }
                    });
                });
                btn.label = "🎨 Open RGB Mask Editor";
                btn.serialize = false;

                const origDraw = node.onDrawBackground;
                node.onDrawBackground = function (ctx) {
                    if (origDraw) origDraw.call(this, ctx);
                    if (!this._rgbPreview) return;

                    const m = 10;
                    const y0 = 175; // Fixed position below widgets
                    const pw = this.size[0] - m * 2;
                    const ph = pw * (this._rgbPreview.height / this._rgbPreview.width);

                    // Draw a neutral dark background behind preview
                    ctx.fillStyle = "#2a2a3a";
                    ctx.fillRect(m - 2, y0 - 2, pw + 4, ph + 4);
                    ctx.drawImage(this._rgbPreview, m, y0, pw, ph);
                };

                node.setSize([340, 180]);
                app.graph.setDirtyCanvas(true);
            });

            return res;
        };
    },
});
