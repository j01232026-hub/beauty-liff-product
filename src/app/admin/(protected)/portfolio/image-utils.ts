const MAX_UPLOAD_WIDTH = 1200;
const MAX_BYTES = 2 * 1024 * 1024;

export const PORTFOLIO_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

type LoadedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

async function loadImage(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // 部分瀏覽器不支援 imageOrientation，改用 <img> 載入
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("無法讀取圖片內容"));
      image.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

// 前端壓縮：寬度上限 1200px 並保留比例，輸出 JPEG；超過 2MB 時逐步降低品質與尺寸
export async function compressPortfolioImage(file: File): Promise<{
  blob: Blob;
  width: number;
  height: number;
}> {
  const loaded = await loadImage(file);
  try {
    const initialWidth = Math.min(MAX_UPLOAD_WIDTH, loaded.width);
    let canvasWidth = Math.max(1, Math.round(initialWidth));
    let canvasHeight = Math.max(
      1,
      Math.round((loaded.height * canvasWidth) / loaded.width),
    );
    let quality = 0.85;
    let blob: Blob | null = null;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("瀏覽器不支援圖片壓縮");

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvasWidth, canvasHeight);
      context.drawImage(loaded.source, 0, 0, canvasWidth, canvasHeight);

      blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/jpeg", quality);
      });
      if (!blob) throw new Error("圖片壓縮失敗");

      if (blob.size <= MAX_BYTES) break;

      if (quality > 0.5) {
        quality = Math.max(0.5, quality - 0.1);
      } else {
        canvasWidth = Math.max(1, Math.round(canvasWidth * 0.85));
        canvasHeight = Math.max(1, Math.round(canvasHeight * 0.85));
        quality = 0.75;
      }
    }

    if (!blob || blob.size > MAX_BYTES) {
      throw new Error("圖片壓縮後仍超過 2MB，請改用較小的照片");
    }

    return { blob, width: canvasWidth, height: canvasHeight };
  } finally {
    loaded.cleanup();
  }
}

export function parsePortfolioTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,，、\n]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
}
