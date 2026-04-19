import { app } from "../../scripts/app.js";

// ─────────────────────────────────────────────
// ConditioningMaskCombineDynamic
// Dynamically grows (positive, negative, mask) triplets as the user connects them.
// Keep MAX_TRIPLETS in sync with the Python node.
// ─────────────────────────────────────────────

const NODE_NAME = "ConditioningMaskCombineDynamic";
const MAX_TRIPLETS = 10;

const TRIPLET_INPUT_TYPES = {
    positive: "CONDITIONING",
    negative: "CONDITIONING",
    mask: "MASK",
};
const TRIPLET_INPUT_KEYS = Object.keys(TRIPLET_INPUT_TYPES);
const TRIPLET_WIDGET_KEYS = ["strength", "cond_area"];

function inputName(kind, i) {
    // "strength" and "cond_area" follow the Python naming of mask_<i>_strength / set_cond_area_<i>
    if (kind === "strength") return `mask_${i}_strength`;
    if (kind === "cond_area") return `set_cond_area_${i}`;
    return `${kind}_${i}`;
}

const TRIPLET_WIDGET_NAMES = (() => {
    const names = new Set();
    for (let i = 1; i <= MAX_TRIPLETS; i++) {
        for (const kind of TRIPLET_WIDGET_KEYS) names.add(inputName(kind, i));
    }
    return names;
})();

function findInput(node, name) {
    if (!node.inputs) return null;
    for (const inp of node.inputs) if (inp.name === name) return inp;
    return null;
}

function tripletIsConnected(node, i) {
    return TRIPLET_INPUT_KEYS.some((kind) => {
        const inp = findInput(node, inputName(kind, i));
        return inp && inp.link != null;
    });
}

function highestConnectedTriplet(node) {
    let highest = 0;
    for (let i = 1; i <= MAX_TRIPLETS; i++) {
        if (tripletIsConnected(node, i)) highest = i;
    }
    return highest;
}

function desiredVisibleCount(node) {
    const connected = highestConnectedTriplet(node);
    return Math.min(MAX_TRIPLETS, Math.max(1, connected + 1));
}

// ── Widget cache ──
// We physically remove widgets from `node.widgets` to hide them (the usual
// `type`/`computeSize` trick leaves combo widgets visible in ComfyUI). To avoid
// losing them, we stash references keyed by name so we can put them back.

function cacheWidgetRefs(node) {
    if (node._momoWidgetCache) return node._momoWidgetCache;
    const cache = {};
    for (const w of node.widgets || []) {
        if (TRIPLET_WIDGET_NAMES.has(w.name)) cache[w.name] = w;
    }
    node._momoWidgetCache = cache;
    return cache;
}

// ── Input slot visibility ──

function removeInputByName(node, name) {
    if (!node.inputs) return;
    const idx = node.inputs.findIndex((x) => x.name === name);
    if (idx < 0) return;
    if (node.inputs[idx].link != null) return; // don't drop a live connection
    node.removeInput(idx);
}

function ensureInput(node, name, type) {
    if (findInput(node, name)) return;
    node.addInput(name, type);
}

function syncTriplets(node) {
    const cache = cacheWidgetRefs(node);
    const desired = desiredVisibleCount(node);

    // 1. Input slots.
    for (let i = 1; i <= MAX_TRIPLETS; i++) {
        const visible = i <= desired;
        for (const kind of TRIPLET_INPUT_KEYS) {
            const name = inputName(kind, i);
            if (visible) ensureInput(node, name, TRIPLET_INPUT_TYPES[kind]);
            else removeInputByName(node, name);
        }
    }

    // 2. Widgets: rebuild node.widgets by keeping any non-triplet widgets in
    //    place and appending the visible triplet widgets in canonical order.
    const nonTripletWidgets = (node.widgets || []).filter(
        (w) => !TRIPLET_WIDGET_NAMES.has(w.name)
    );
    const visibleTripletWidgets = [];
    for (let i = 1; i <= desired; i++) {
        for (const kind of TRIPLET_WIDGET_KEYS) {
            const w = cache[inputName(kind, i)];
            if (w) visibleTripletWidgets.push(w);
        }
    }
    node.widgets = [...nonTripletWidgets, ...visibleTripletWidgets];

    // 3. Re-snap node size to the new content.
    const min = node.computeSize();
    node.size[0] = Math.max(node.size[0], min[0]);
    node.size[1] = min[1];
    node.setDirtyCanvas(true, true);
}

app.registerExtension({
    name: "Momo.ConditioningMaskCombineDynamic",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_NAME) return;

        const origCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            origCreated?.apply(this, arguments);
            // Cache immediately while every widget is still in node.widgets,
            // then sync once LiteGraph has settled.
            cacheWidgetRefs(this);
            requestAnimationFrame(() => syncTriplets(this));
        };

        const origOnConnectionsChange = nodeType.prototype.onConnectionsChange;
        nodeType.prototype.onConnectionsChange = function (type, slot, connected, link_info, input_info) {
            origOnConnectionsChange?.apply(this, arguments);
            // type 1 = input slot (LiteGraph.INPUT)
            if (type !== 1) return;
            requestAnimationFrame(() => syncTriplets(this));
        };

        // When a workflow is loaded, inputs/widgets are re-hydrated; re-sync.
        const origConfigure = nodeType.prototype.configure;
        nodeType.prototype.configure = function () {
            origConfigure?.apply(this, arguments);
            cacheWidgetRefs(this);
            requestAnimationFrame(() => syncTriplets(this));
        };
    },
});
