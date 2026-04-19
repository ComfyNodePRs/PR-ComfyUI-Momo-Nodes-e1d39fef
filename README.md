# 🎨 ComfyUI-Momo-Nodes

Custom nodes for [ComfyUI](https://github.com/comfyanonymous/ComfyUI) by **Momo**.

A growing collection of quality-of-life nodes focused on masking, visual editing, and workflow improvements.

---

## Nodes

### RGB Mask Editor ✏️

An interactive visual editor for creating RGB color masks directly inside ComfyUI — with drag-and-drop shape manipulation, rotation, layers, and multiple shape types.

**Features:**
- Interactive canvas editor with click-drag shape creation
- 9 shape types: rectangle, ellipse, triangle, diamond, pentagon, hexagon, star, arrow, cross
- Move, resize, and rotate shapes with intuitive handles
- Layer system with z-index ordering
- Per-shape color, opacity, rotation controls
- Undo/Redo (Ctrl+Z / Ctrl+Y)
- Keyboard shortcuts (V = Select, R = Rect, E = Ellipse, Del = Delete)
- Shift + rotate for 15° snapping
- Resolution-independent (coordinates stored as percentages)
- Live preview on the node after saving

### RGB Mask Splitter 🔀

Companion node that splits an RGB mask image into separate masks by color matching with configurable tolerance. Useful for applying different conditioning/prompts to each color region.

---

## Installation

### Manual

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/Phykrex/ComfyUI-Momo-Nodes.git
```

Restart ComfyUI. No additional dependencies required (uses Pillow, torch, numpy — already included with ComfyUI).

### ComfyUI Manager

Search for **Momo Nodes** in the ComfyUI Manager and install.

---

## Usage

Find all nodes under the **MomoNodes/** category in the right-click node menu.

### RGB Mask Editor workflow

```
RGB Mask Editor ✏️ → RGB Mask Splitter 🔀 → Conditioning (Set Mask) → KSampler
```

1. Add **RGB Mask Editor** node, set width/height/background color
2. Click **🎨 Open RGB Mask Editor** to launch the visual editor
3. Draw shapes with different colors for different regions
4. Apply & Close to save
5. Connect to **RGB Mask Splitter** to extract individual masks per color
6. Use each mask with different conditioning for regional prompting

---

## License

MIT
