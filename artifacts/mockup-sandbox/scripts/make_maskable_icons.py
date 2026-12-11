from pathlib import Path

from PIL import Image

BACKGROUND_RGB = (247, 246, 241)
SAFE_ZONE_RATIO = 0.8
SIZES = (192, 512)


def main() -> None:
    public_dir = Path(__file__).resolve().parent.parent / "public"
    emblem_path = public_dir / "gothos-owl-emblem.png"
    if not emblem_path.is_file():
        raise SystemExit(f"Missing source emblem: {emblem_path}")

    with Image.open(emblem_path) as source:
        emblem = source.convert("RGBA")
        src_width, src_height = emblem.size
        if src_width <= 0 or src_height <= 0:
            raise SystemExit(f"Invalid emblem dimensions: {src_width}x{src_height}")

        for size in SIZES:
            max_side = round(size * SAFE_ZONE_RATIO)
            if src_width >= src_height:
                target_width = max_side
                target_height = max(1, round(src_height * (max_side / src_width)))
            else:
                target_height = max_side
                target_width = max(1, round(src_width * (max_side / src_height)))

            resized = emblem.resize((target_width, target_height), Image.Resampling.LANCZOS)
            canvas = Image.new("RGB", (size, size), BACKGROUND_RGB)
            offset_x = (size - target_width) // 2
            offset_y = (size - target_height) // 2
            canvas.paste(resized, (offset_x, offset_y), resized.getchannel("A"))

            output_path = public_dir / f"maskable-{size}x{size}.png"
            canvas.save(output_path, format="PNG", optimize=True)
            print(f"{output_path.name} ({size}x{size})")


if __name__ == "__main__":
    main()
