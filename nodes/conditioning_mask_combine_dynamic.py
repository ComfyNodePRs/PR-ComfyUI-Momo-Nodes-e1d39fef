"""
ConditioningMaskCombineDynamic

Combines N (positive, negative, mask) triplets into a single positive/negative
conditioning pair. Each triplet has its own `mask_strength` and `set_cond_area`
(default or "mask bounds").

The node starts with a single triplet slot and grows one more every time you
connect an input — managed by the companion JS in `js/conditioning_mask_combine_dynamic.js`.
"""

MAX_TRIPLETS = 10


def _append_masked_cond(cond_entry, mask, accumulator, set_area_to_bounds, strength):
    new_entry = [cond_entry[0], cond_entry[1].copy()]
    new_entry[1]["mask"] = mask
    new_entry[1]["set_area_to_bounds"] = set_area_to_bounds
    new_entry[1]["mask_strength"] = strength
    accumulator.append(new_entry)


class ConditioningMaskCombineDynamic:

    @classmethod
    def INPUT_TYPES(cls):
        optional = {}
        for i in range(1, MAX_TRIPLETS + 1):
            optional[f"positive_{i}"] = ("CONDITIONING",)
            optional[f"negative_{i}"] = ("CONDITIONING",)
            optional[f"mask_{i}"] = ("MASK",)
            optional[f"mask_{i}_strength"] = ("FLOAT", {
                "default": 1.0, "min": 0.0, "max": 10.0, "step": 0.01,
            })
            optional[f"set_cond_area_{i}"] = (
                ["default", "mask bounds"],
                {"default": "default"},
            )
        return {"required": {}, "optional": optional}

    RETURN_TYPES = ("CONDITIONING", "CONDITIONING")
    RETURN_NAMES = ("combined_positive", "combined_negative")
    FUNCTION = "combine"
    CATEGORY = "MomoNodes/conditioning"
    DESCRIPTION = (
        "Combine N (positive, negative, mask) triplets with per-triplet "
        "mask_strength and set_cond_area. Connect a triplet and the next "
        "one appears automatically."
    )

    def combine(self, **kwargs):
        combined_positive = []
        combined_negative = []

        for i in range(1, MAX_TRIPLETS + 1):
            positive = kwargs.get(f"positive_{i}")
            negative = kwargs.get(f"negative_{i}")
            mask = kwargs.get(f"mask_{i}")
            if positive is None or negative is None or mask is None:
                continue

            strength = kwargs.get(f"mask_{i}_strength", 1.0)
            cond_area = kwargs.get(f"set_cond_area_{i}", "default")
            set_area_to_bounds = cond_area == "mask bounds"

            if mask.ndim < 3:
                mask = mask.unsqueeze(0)

            for t in positive:
                _append_masked_cond(t, mask, combined_positive, set_area_to_bounds, strength)
            for t in negative:
                _append_masked_cond(t, mask, combined_negative, set_area_to_bounds, strength)

        return (combined_positive, combined_negative)
