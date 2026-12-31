import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

// 只轉換指定店家的既有圖片：先寫備份清單，再逐張轉 WebP、上傳新檔、更新資料庫引用。
// 原始檔案不刪除，失敗項目完整列在 manifest.failures（不會靜默跳過）。
// 用法：node --env-file=.env.local scripts/convert-images-to-webp.mjs --shop-id=<uuid> [--manifest=<path>]

const BUCKETS = {
  service: "service-images",
  banner: "shop-assets",
  portfolio: "portfolio",
  product: "product-images",
};

const TARGETS = {
  logo: { maxWidth: 600, maxHeight: 600, fit: "inside", quality: 84 },
  service: { maxWidth: 1200, maxHeight: 1200, fit: "inside", quality: 82 },
  banner: { maxWidth: 1500, maxHeight: 375, fit: "cover", quality: 82 },
  portfolio: { maxWidth: 1200, fit: "inside", quality: 82 },
  product: { maxWidth: 1200, maxHeight: 1200, fit: "inside", quality: 82 },
};
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

function parseArgs(argv) {
  const args = {};
  for (const item of argv.slice(2)) {
    if (!item.startsWith("--")) continue;
    const index = item.indexOf("=");
    if (index < 0) args[item.slice(2)] = "1";
    else args[item.slice(2, index)] = item.slice(index + 1);
  }
  return args;
}

function storagePathFromUrl(url, bucket) {
  if (!url || typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const index = url.indexOf(marker);
  if (index < 0) return null;
  const value = url.slice(index + marker.length).split("?")[0] ?? "";
  try {
    return decodeURIComponent(value) || null;
  } catch {
    return value || null;
  }
}

function isManagedStorageUrl(url, buckets = Object.values(BUCKETS)) {
  return buckets.some((bucket) => storagePathFromUrl(url, bucket) !== null);
}

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

const args = parseArgs(process.argv);
const shopId = String(args["shop-id"] ?? "").trim();
if (!shopId) {
  console.error("ERROR: 必須指定 --shop-id=<uuid>，批次轉換只會處理該店家圖片。");
  process.exit(2);
}

const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
if (!supabaseUrl || !serviceKey) {
  console.error("ERROR: 缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY。");
  process.exit(2);
}
const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const manifestPath = path.resolve(
  args.manifest || path.join("backups", `image-webp-${shopId}-${nowStamp()}.json`),
);
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });

function writeManifest(manifest) {
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
}

function log(event, payload) {
  console.info(`[m101/image-webp] ${event} ${JSON.stringify(payload)}`);
}

async function main() {
  const { data: shop, error: shopError } = await supabase
    .from("shops")
    .select("id, name, logo_url, header_bg_image_url")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop) {
    throw new Error(`找不到店家 ${shopId}: ${shopError?.message ?? "not_found"}`);
  }

  const [categoriesRes, servicesRes, portfolioRes, productsRes] = await Promise.all([
    supabase
      .from("service_categories")
      .select("id, image_url")
      .eq("shop_id", shopId),
    supabase.from("services").select("id, image_url").eq("shop_id", shopId),
    supabase
      .from("portfolio_items")
      .select("id, image_url, width, height, images, cover_index")
      .eq("shop_id", shopId),
    supabase.from("products").select("id, image_url").eq("shop_id", shopId),
  ]);
  for (const [label, result] of [
    ["service_categories", categoriesRes],
    ["services", servicesRes],
    ["portfolio_items", portfolioRes],
    ["products", productsRes],
  ]) {
    if (result.error) throw new Error(`讀取 ${label} 失敗: ${result.error.message}`);
  }

  const categories = categoriesRes.data ?? [];
  const services = servicesRes.data ?? [];
  const portfolioRows = portfolioRes.data ?? [];
  const products = productsRes.data ?? [];

  const jobMap = new Map();
  const skipped = [];
  const alreadyWebp = [];

  function addReference({
    table,
    rowId,
    field,
    url,
    bucket,
    target,
    extra,
  }) {
    if (!url || typeof url !== "string") return;
    const storagePath = storagePathFromUrl(url, bucket);
    if (!storagePath) {
      // 例如內建 Logo／Banner、外部網址：不在管理的 Storage bucket 內，不動
      if (isManagedStorageUrl(url)) {
        skipped.push({
          table,
          rowId,
          field,
          url,
          reason: "bucket_mismatch",
        });
      }
      return;
    }
    if (!storagePath.startsWith(`${shopId}/`)) {
      skipped.push({
        table,
        rowId,
        field,
        url,
        bucket,
        path: storagePath,
        reason: "outside_shop_prefix",
      });
      return;
    }
    const key = `${bucket}|${storagePath}`;
    if (storagePath.toLowerCase().endsWith(".webp")) {
      if (!alreadyWebp.some((item) => item.key === key)) {
        alreadyWebp.push({ key, bucket, path: storagePath, url });
      }
      return;
    }
    const existing = jobMap.get(key);
    if (existing) {
      existing.references.push({ table, rowId, field, ...(extra ?? {}) });
      return;
    }
    jobMap.set(key, {
      key,
      bucket,
      path: storagePath,
      url,
      target,
      references: [{ table, rowId, field, ...(extra ?? {}) }],
    });
  }

  addReference({
    table: "shops",
    rowId: shop.id,
    field: "logo_url",
    url: shop.logo_url,
    bucket: BUCKETS.service,
    target: "logo",
  });
  addReference({
    table: "shops",
    rowId: shop.id,
    field: "header_bg_image_url",
    url: shop.header_bg_image_url,
    bucket: BUCKETS.banner,
    target: "banner",
  });
  for (const row of categories) {
    addReference({
      table: "service_categories",
      rowId: row.id,
      field: "image_url",
      url: row.image_url,
      bucket: BUCKETS.service,
      target: "service",
    });
  }
  for (const row of services) {
    addReference({
      table: "services",
      rowId: row.id,
      field: "image_url",
      url: row.image_url,
      bucket: BUCKETS.service,
      target: "service",
    });
  }
  for (const row of products) {
    addReference({
      table: "products",
      rowId: row.id,
      field: "image_url",
      url: row.image_url,
      bucket: BUCKETS.product,
      target: "product",
    });
  }
  for (const row of portfolioRows) {
    if (Array.isArray(row.images)) {
      row.images.forEach((image, imageIndex) => {
        if (image && typeof image === "object" && typeof image.url === "string") {
          addReference({
            table: "portfolio_items",
            rowId: row.id,
            field: "images",
            url: image.url,
            bucket: BUCKETS.portfolio,
            target: "portfolio",
            extra: { imageIndex },
          });
        }
      });
    }
    addReference({
      table: "portfolio_items",
      rowId: row.id,
      field: "image_url",
      url: row.image_url,
      bucket: BUCKETS.portfolio,
      target: "portfolio",
    });
  }

  const jobs = Array.from(jobMap.values());
  const manifest = {
    generatedAt: new Date().toISOString(),
    shopId,
    shopName: shop.name,
    mode: "shop-scoped",
    manifestPath,
    originalFilesKept: true,
    backup: jobs.map((job) => ({
      key: job.key,
      bucket: job.bucket,
      path: job.path,
      url: job.url,
      target: job.target,
      references: job.references,
    })),
    alreadyWebp,
    skipped,
    results: [],
    failures: [],
    dbUpdates: [],
  };
  // 轉換前先落地備份清單
  writeManifest(manifest);
  log("manifest_written_before_conversion", {
    shopId,
    manifestPath,
    jobs: jobs.length,
    alreadyWebp: alreadyWebp.length,
    skipped: skipped.length,
  });

  const convertedByKey = new Map();
  for (const job of jobs) {
    const baseRef = job.references[0] ?? {};
    try {
      const response = await fetch(job.url, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`download_failed_http_${response.status}`);
      }
      const input = Buffer.from(await response.arrayBuffer());
      if (input.length === 0) throw new Error("empty_source_file");
      const target = TARGETS[job.target] ?? TARGETS.service;
      let data = null;
      let info = null;
      let quality = target.quality;
      while (quality >= 55) {
        const image = sharp(input, {
          failOn: "error",
          limitInputPixels: 50_000_000,
        }).rotate();
        if (target.maxHeight) {
          image.resize({
            width: target.maxWidth,
            height: target.maxHeight,
            fit: target.fit,
            withoutEnlargement: true,
          });
        } else {
          image.resize({
            width: target.maxWidth,
            withoutEnlargement: true,
          });
        }
        const encoded = await image
          .webp({ quality, effort: 4 })
          .toBuffer({ resolveWithObject: true });
        data = encoded.data;
        info = encoded.info;
        // 若 WebP 仍比原檔大，逐步降品質直到真的變小（最低 55）
        if (data.length < input.length || quality <= 55) break;
        quality -= 8;
      }
      if (!data || !info) throw new Error("encode_failed");
      if (data.length > MAX_OUTPUT_BYTES) {
        throw new Error(`output_too_large_${data.length}`);
      }
      const newPath = `${shopId}/${crypto.randomUUID()}.webp`;
      const { error: uploadError } = await supabase.storage
        .from(job.bucket)
        .upload(newPath, data, {
          contentType: "image/webp",
          upsert: false,
          cacheControl: "31536000",
        });
      if (uploadError) {
        throw new Error(`upload_failed_${uploadError.message}`);
      }
      const { data: publicUrlData } = supabase.storage
        .from(job.bucket)
        .getPublicUrl(newPath);
      const newUrl = publicUrlData.publicUrl;
      const result = {
        bucket: job.bucket,
        oldPath: job.path,
        oldUrl: job.url,
        newPath,
        newUrl,
        width: info.width,
        height: info.height,
        originalBytes: input.length,
        newBytes: data.length,
        references: job.references,
      };
      convertedByKey.set(job.key, result);
      manifest.results.push(result);
      log("converted", {
        shopId,
        table: baseRef.table ?? null,
        rowId: baseRef.rowId ?? null,
        bucket: job.bucket,
        target: job.target,
        originalBytes: input.length,
        newBytes: data.length,
        width: info.width,
        height: info.height,
        newUrl,
      });
    } catch (error) {
      const failure = {
        key: job.key,
        bucket: job.bucket,
        path: job.path,
        url: job.url,
        target: job.target,
        references: job.references,
        stage: "convert_or_upload",
        error: error instanceof Error ? error.message : String(error),
      };
      manifest.failures.push(failure);
      log("failed", { shopId, ...failure });
    }
    writeManifest(manifest);
  }

  function mapped(url, bucket) {
    const storagePath = storagePathFromUrl(url, bucket);
    if (!storagePath) return null;
    return convertedByKey.get(`${bucket}|${storagePath}`) ?? null;
  }

  async function updateRow(table, rowId, payload, field, options) {
    let query = supabase.from(table).update(payload).eq("id", rowId);
    if (options?.shopScoped !== false) {
      query = query.eq("shop_id", shopId);
    }
    const { error } = await query;
    if (error) {
      const failure = {
        table,
        rowId,
        field,
        stage: "db_update",
        error: error.message,
      };
      manifest.failures.push(failure);
      log("failed", { shopId, ...failure });
      writeManifest(manifest);
      return false;
    }
    manifest.dbUpdates.push({ table, rowId, fields: Object.keys(payload) });
    writeManifest(manifest);
    return true;
  }

  const shopUpdate = {};
  const logoMapped = mapped(shop.logo_url, BUCKETS.service);
  if (logoMapped) shopUpdate.logo_url = logoMapped.newUrl;
  const bannerMapped = mapped(shop.header_bg_image_url, BUCKETS.banner);
  if (bannerMapped) shopUpdate.header_bg_image_url = bannerMapped.newUrl;
  if (Object.keys(shopUpdate).length > 0) {
    await updateRow("shops", shop.id, shopUpdate, "shop_assets", {
      shopScoped: false,
    });
  }

  for (const row of categories) {
    const hit = mapped(row.image_url, BUCKETS.service);
    if (hit) await updateRow("service_categories", row.id, { image_url: hit.newUrl }, "image_url");
  }
  for (const row of services) {
    const hit = mapped(row.image_url, BUCKETS.service);
    if (hit) await updateRow("services", row.id, { image_url: hit.newUrl }, "image_url");
  }
  for (const row of products) {
    const hit = mapped(row.image_url, BUCKETS.product);
    if (hit) await updateRow("products", row.id, { image_url: hit.newUrl }, "image_url");
  }
  for (const row of portfolioRows) {
    const payload = {};
    let imagesChanged = false;
    let nextImages = null;
    if (Array.isArray(row.images)) {
      nextImages = row.images.map((image) => {
        if (!image || typeof image !== "object" || typeof image.url !== "string") {
          return image;
        }
        const hit = mapped(image.url, BUCKETS.portfolio);
        if (!hit) return image;
        imagesChanged = true;
        return { ...image, url: hit.newUrl, width: hit.width, height: hit.height };
      });
    }
    if (imagesChanged) payload.images = nextImages;

    const topHit = mapped(row.image_url, BUCKETS.portfolio);
    if (topHit) {
      payload.image_url = topHit.newUrl;
      payload.width = topHit.width;
      payload.height = topHit.height;
    } else if (imagesChanged && Array.isArray(nextImages) && nextImages.length > 0) {
      const rawCoverIndex = Number(row.cover_index);
      const index =
        Number.isInteger(rawCoverIndex) &&
        rawCoverIndex >= 0 &&
        rawCoverIndex < nextImages.length
          ? rawCoverIndex
          : 0;
      const cover = nextImages[index];
      if (cover && typeof cover === "object" && typeof cover.url === "string") {
        const coverHit = mapped(
          Array.isArray(row.images) ? row.images[index]?.url : null,
          BUCKETS.portfolio,
        );
        if (coverHit) {
          payload.image_url = cover.url;
          payload.width = Number(cover.width);
          payload.height = Number(cover.height);
        }
      }
    }

    if (Object.keys(payload).length > 0) {
      await updateRow("portfolio_items", row.id, payload, "images");
    }
  }

  manifest.finishedAt = new Date().toISOString();
  manifest.summary = {
    shopId,
    converted: manifest.results.length,
    alreadyWebp: manifest.alreadyWebp.length,
    skipped: manifest.skipped.length,
    updatedRows: manifest.dbUpdates.length,
    failures: manifest.failures.length,
  };
  writeManifest(manifest);
  log("done", { ...manifest.summary, manifestPath });
  if (manifest.failures.length > 0) {
    console.error(
      `[m101/image-webp] 有 ${manifest.failures.length} 筆失敗，明細見 ${manifestPath}`,
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[m101/image-webp] fatal", error);
  process.exit(1);
});
