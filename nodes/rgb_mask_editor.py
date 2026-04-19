import torch
import numpy as np
import json
import math
from PIL import Image, ImageDraw


# ── Shape polygon generators (returns list of (x, y) tuples in 0-1 space) ──

def _polygon(n):
    pts = []
    for i in range(n):
        a = (math.pi * 2 * i) / n - math.pi / 2
        pts.append((0.5 + 0.5 * math.cos(a), 0.5 + 0.5 * math.sin(a)))
    return pts

def _star(points=5, inner_r=0.38):
    pts = []
    for i in range(points * 2):
        a = (math.pi * 2 * i) / (points * 2) - math.pi / 2
        r = 0.5 if i % 2 == 0 else inner_r
        pts.append((0.5 + r * math.cos(a), 0.5 + r * math.sin(a)))
    return pts

SHAPE_PATHS = {
    "triangle": lambda: [(0.5, 0), (1, 1), (0, 1)],
    "diamond": lambda: [(0.5, 0), (1, 0.5), (0.5, 1), (0, 0.5)],
    "pentagon": lambda: _polygon(5),
    "hexagon": lambda: _polygon(6),
    "star": lambda: _star(5, 0.38),
    "arrow_right": lambda: [(0, 0.25), (0.65, 0.25), (0.65, 0), (1, 0.5), (0.65, 1), (0.65, 0.75), (0, 0.75)],
    "cross": lambda: [
        (0.3, 0), (0.7, 0), (0.7, 0.3), (1, 0.3), (1, 0.7), (0.7, 0.7),
        (0.7, 1), (0.3, 1), (0.3, 0.7), (0, 0.7), (0, 0.3), (0.3, 0.3),
    ],
}


def _rotate_point(px, py, cx, cy, angle):
    """Rotate point (px, py) around center (cx, cy) by angle in radians."""
    cos_a = math.cos(angle)
    sin_a = math.sin(angle)
    dx = px - cx
    dy = py - cy
    return cx + dx * cos_a - dy * sin_a, cy + dx * sin_a + dy * cos_a


class RGBMaskEditor:
    """
    ComfyUI node: interactive RGB mask editor with shapes, rotation, and layers.
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "width": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "height": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "bg_color": ("STRING", {"default": "#FF0000"}),
                "shapes_json": ("STRING", {
                    "default": "[]",
                    "multiline": True,
                    "dynamicPrompts": False,
                }),
            },
        }

    RETURN_TYPES = ("IMAGE", "MASK",)
    RETURN_NAMES = ("image", "mask",)
    FUNCTION = "generate_mask"
    CATEGORY = "MomoNodes/mask"

    def generate_mask(self, width, height, bg_color, shapes_json):
        bg_r, bg_g, bg_b = self._hex_to_rgb(bg_color)
        img = Image.new("RGBA", (width, height), (bg_r, bg_g, bg_b, 255))

        try:
            shapes = json.loads(shapes_json)
        except json.JSONDecodeError:
            shapes = []

        shapes.sort(key=lambda s: s.get("z_index", 0))

        for shape in shapes:
            self._draw_shape(img, shape, width, height)

        # Convert RGBA → RGB
        rgb_img = Image.new("RGB", (width, height), (bg_r, bg_g, bg_b))
        rgb_img.paste(img, mask=img.split()[3])

        img_array = np.array(rgb_img).astype(np.float32) / 255.0
        img_tensor = torch.from_numpy(img_array).unsqueeze(0)

        gray = np.array(rgb_img.convert("L")).astype(np.float32) / 255.0
        mask_tensor = torch.from_numpy(gray).unsqueeze(0)

        return (img_tensor, mask_tensor,)

    def _hex_to_rgb(self, hex_color):
        hex_color = hex_color.lstrip("#")
        if len(hex_color) == 3:
            hex_color = "".join(c * 2 for c in hex_color)
        try:
            return tuple(int(hex_color[i:i + 2], 16) for i in (0, 2, 4))
        except (ValueError, IndexError):
            return (255, 0, 0)

    def _draw_shape(self, img, shape, canvas_w, canvas_h):
        shape_type = shape.get("type", "rectangle")
        color_hex = shape.get("color", "#00FF00")
        color = self._hex_to_rgb(color_hex)
        opacity = shape.get("opacity", 1.0)
        rotation = shape.get("rotation", 0)

        x = shape.get("x", 0.0) * canvas_w
        y = shape.get("y", 0.0) * canvas_h
        w = shape.get("w", 0.1) * canvas_w
        h = shape.get("h", 0.1) * canvas_h

        alpha = int(opacity * 255)
        rgba = color + (alpha,)

        # Center of shape
        cx = x + w / 2
        cy = y + h / 2

        # Create a temporary layer for this shape
        layer = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(layer)

        if shape_type == "ellipse":
            if abs(rotation) < 0.01:
                draw.ellipse([int(x), int(y), int(x + w), int(y + h)], fill=rgba)
            else:
                # Draw ellipse on a small buffer, rotate, paste
                buf_w = int(w) + 4
                buf_h = int(h) + 4
                if buf_w < 2 or buf_h < 2:
                    return
                buf = Image.new("RGBA", (buf_w, buf_h), (0, 0, 0, 0))
                buf_draw = ImageDraw.Draw(buf)
                buf_draw.ellipse([2, 2, buf_w - 2, buf_h - 2], fill=rgba)
                buf = buf.rotate(-math.degrees(rotation), resample=Image.BICUBIC, expand=True, center=(buf_w // 2, buf_h // 2))
                paste_x = int(cx - buf.width / 2)
                paste_y = int(cy - buf.height / 2)
                layer.paste(buf, (paste_x, paste_y), buf)

        elif shape_type == "rectangle":
            if abs(rotation) < 0.01:
                draw.rectangle([int(x), int(y), int(x + w), int(y + h)], fill=rgba)
            else:
                # Rotated rectangle as polygon
                corners = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
                rotated = [_rotate_point(px, py, cx, cy, rotation) for px, py in corners]
                draw.polygon([(int(px), int(py)) for px, py in rotated], fill=rgba)

        elif shape_type in SHAPE_PATHS:
            # Polygon shapes
            pts_norm = SHAPE_PATHS[shape_type]()
            pts = [(x + p[0] * w, y + p[1] * h) for p in pts_norm]
            if abs(rotation) > 0.01:
                pts = [_rotate_point(px, py, cx, cy, rotation) for px, py in pts]
            draw.polygon([(int(px), int(py)) for px, py in pts], fill=rgba)

        # Composite layer onto main image
        img.alpha_composite(layer)


class RGBMaskSplitter:
    """Splits an RGB image into individual color channel masks."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image": ("IMAGE",),
            },
            "optional": {
                "color_1": ("STRING", {"default": "#FF0000"}),
                "color_2": ("STRING", {"default": "#00FF00"}),
                "color_3": ("STRING", {"default": "#0000FF"}),
                "tolerance": ("INT", {"default": 30, "min": 0, "max": 128, "step": 1}),
            },
        }

    RETURN_TYPES = ("MASK", "MASK", "MASK",)
    RETURN_NAMES = ("mask_1", "mask_2", "mask_3",)
    FUNCTION = "split_masks"
    CATEGORY = "MomoNodes/mask"

    def split_masks(self, image, color_1="#FF0000", color_2="#00FF00", color_3="#0000FF", tolerance=30):
        img = image[0].cpu().numpy() * 255.0

        masks = []
        for hex_color in [color_1, color_2, color_3]:
            target = np.array(self._hex_to_rgb(hex_color), dtype=np.float32)
            diff = np.sqrt(np.sum((img - target) ** 2, axis=-1))
            mask = (diff <= tolerance).astype(np.float32)
            masks.append(torch.from_numpy(mask).unsqueeze(0))

        return tuple(masks)

    def _hex_to_rgb(self, hex_color):
        hex_color = hex_color.lstrip("#")
        if len(hex_color) == 3:
            hex_color = "".join(c * 2 for c in hex_color)
        try:
            return tuple(int(hex_color[i:i + 2], 16) for i in (0, 2, 4))
        except (ValueError, IndexError):
            return (255, 0, 0)

