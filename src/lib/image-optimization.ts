import sharp from "sharp";

export type OptimizeWebpOptions = {
  maxWidth: number;
  maxHeight?: number;
  quality?: number;
  fit?: "inside" | "cover";
};

export type OptimizedWebpImage = {
  bytes: Uint8Array;
  width: number;
  height: number;
  mime: "image/webp";
  extension: "webp";
  originalBytes: number;
};

// 統一將後台上傳與既有舊圖轉為 WebP，依顯示尺寸縮圖、去除 EXIF，不保留原圖大檔。
export async function optimizeImageToWebp(
  input: Uint8Array,
  options: OptimizeWebpOptions,
): Promise<OptimizedWebpImage> {
  if (input.byteLength === 0) {
    throw new Error("empty_image");
  }
  const pipeline = sharp(Buffer.from(input), {
    failOn: "error",
    limitInputPixels: 50_000_000,
  }).rotate();
  if (options.maxHeight) {
    pipeline.resize({
      width: options.maxWidth,
      height: options.maxHeight,
      fit: options.fit ?? "inside",
      withoutEnlargement: true,
    });
  } else {
    pipeline.resize({
      width: options.maxWidth,
      withoutEnlargement: true,
    });
  }
  const { data, info } = await pipeline
    .webp({ quality: options.quality ?? 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return {
    bytes: new Uint8Array(data),
    width: info.width,
    height: info.height,
    mime: "image/webp",
    extension: "webp",
    originalBytes: input.byteLength,
  };
}
