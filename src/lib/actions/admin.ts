"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "../auth/session";
import { db } from "../db";
import {
  blogs,
  collections,
  coupons,
  heroBanners,
  orders,
  productCollections,
  productImages,
  productOptions,
  products,
  productVariants,
  storeSettings,
} from "../db/schema";
import { uploadObject } from "../storage";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user?.isAdmin) {
    throw new Error("অননুমোদিত অ্যাক্সেস। শুধুমাত্র অ্যাডমিনরা এই পরিবর্তন করতে পারবেন।");
  }
  return user;
}

function parseDisplayOrder(value: FormDataEntryValue | null) {
  const parsed = Number.parseInt(String(value ?? "0"), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function updateOrderStatusAction(orderId: string, status: string) {
  try {
    await requireAdmin();
    await db
      .update(orders)
      .set({ status, updatedAt: new Date() })
      .where(eq(orders.id, orderId));

    revalidatePath("/admin/orders");
    return { success: true, error: "" };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : "";
    return { success: false, error: errMsg || "স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।" };
  }
}

export async function createProductAction(formData: FormData) {
  try {
    await requireAdmin();
    const title = (formData.get("title") as string)?.trim();
    const handle =
      (formData.get("handle") as string)?.trim() ||
      title?.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const description = (formData.get("description") as string)?.trim() || "";
    const shortDescription =
      (formData.get("shortDescription") as string)?.trim() || null;
    const price = Number(formData.get("price") || 0);
    let imageUrl = (formData.get("imageUrl") as string)?.trim() || "";
    const imageFile = formData.get("image") as File | null;
    const collectionId = formData.get("collectionId") as string;

    if (!title || !handle) {
      return { success: false, error: "পণ্যের শিরোনাম এবং হ্যান্ডেল আবশ্যক।" };
    }

    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const key = `products/${handle}-${Date.now()}.${ext}`;
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        imageUrl = await uploadObject({
          key,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });
      } catch (uploadErr) {
        console.error("Failed to upload product image to S3:", uploadErr);
      }
    }

    const id = `prod_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date();

    const allowCoupons = formData.get("allowCoupons") !== "false";
    const isPreOrder = formData.get("isPreOrder") === "true";
    const preOrderNote = (formData.get("preOrderNote") as string)?.trim() || null;

    await db.insert(products).values({
      id,
      title,
      handle,
      description,
      shortDescription,
      allowCoupons,
      isPreOrder,
      preOrderNote,
      createdAt: now,
      updatedAt: now,
    });

    if (imageUrl) {
      await db.insert(productImages).values({
        id: crypto.randomUUID(),
        productId: id,
        url: imageUrl,
        altText: title,
        width: 800,
        height: 800,
        position: 0,
      });
    }

    const variantsJson = formData.get("variants") as string;
    const rootUnit = (formData.get("unit") as string) || "packet";

    if (variantsJson) {
      try {
        const variantsList = JSON.parse(variantsJson);
        const optionValues: string[] = [];

        for (let i = 0; i < variantsList.length; i++) {
          const v = variantsList[i];
          const variantTitle = v.title || "স্ট্যান্ডার্ড প্যাক";
          optionValues.push(variantTitle);

          await db.insert(productVariants).values({
            id: crypto.randomUUID(),
            productId: id,
            title: variantTitle,
            priceAmount: Number(v.price || price || 0),
            compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
            inventoryQuantity: Number(v.inventoryQuantity ?? 15),
            unit: v.unit || rootUnit,
            position: i,
            availableForSale: true,
            selectedOptions: [
              {
                name: "পরিমাণ",
                value: variantTitle,
              },
            ],
          });
        }

        // Create or update product options for this product
        if (optionValues.length > 0) {
          await db.insert(productOptions).values({
            id: crypto.randomUUID(),
            productId: id,
            name: "পরিমাণ",
            position: 0,
            values: optionValues,
          });
        }
      } catch {
        // Fallback if variants JSON parsing fails
        await db.insert(productVariants).values({
          id: crypto.randomUUID(),
          productId: id,
          title: "স্ট্যান্ডার্ড প্যাক",
          priceAmount: price,
          inventoryQuantity: 15,
          unit: rootUnit,
          availableForSale: true,
          selectedOptions: [
            {
              name: "পরিমাণ",
              value: "স্ট্যান্ডার্ড প্যাক",
            },
          ],
        });
      }
    } else {
      await db.insert(productVariants).values({
        id: crypto.randomUUID(),
        productId: id,
        title: "স্ট্যান্ডার্ড প্যাক",
        priceAmount: price,
        inventoryQuantity: 15,
        unit: rootUnit,
        availableForSale: true,
        selectedOptions: [
          {
            name: "পরিমাণ",
            value: "স্ট্যান্ডার্ড প্যাক",
          },
        ],
      });
    }

    if (collectionId) {
      await db.insert(productCollections).values({
        productId: id,
        collectionId,
      });
    }

    revalidatePath("/admin/products");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "পণ্য তৈরি ব্যর্থ হয়েছে।" };
  }
}

export async function updateProductAction(formData: FormData) {
  try {
    await requireAdmin();
    const id = formData.get("id") as string;
    const title = (formData.get("title") as string)?.trim();
    const description = (formData.get("description") as string)?.trim() || "";
    const shortDescription =
      (formData.get("shortDescription") as string)?.trim() || null;
    const availableForSale = formData.get("availableForSale") === "true";
    const allowCoupons = formData.get("allowCoupons") !== "false";
    const isPreOrder = formData.get("isPreOrder") === "true";
    const preOrderNote = (formData.get("preOrderNote") as string)?.trim() || null;
    const collectionId = (formData.get("collectionId") as string) || null;
    const variantsJson = formData.get("variants") as string;

    if (!id || !title) {
      return { success: false, error: "পণ্যের আইডি এবং শিরোনাম প্রয়োজন।" };
    }

    const now = new Date();
    await db
      .update(products)
      .set({
        title,
        description,
        shortDescription,
        availableForSale,
        allowCoupons,
        isPreOrder,
        preOrderNote,
        updatedAt: now,
      })
      .where(eq(products.id, id));

    if (variantsJson) {
      try {
        const variantsList = JSON.parse(variantsJson);
        const rootUnit = (formData.get("unit") as string) || "packet";
        const optionValues: string[] = [];

        for (let i = 0; i < variantsList.length; i++) {
          const v = variantsList[i];
          const variantTitle = v.title || "স্ট্যান্ডার্ড প্যাক";
          optionValues.push(variantTitle);

          const variantData = {
            title: variantTitle,
            priceAmount: Number(v.price || 0),
            compareAtPrice: v.compareAtPrice
              ? Number(v.compareAtPrice)
              : null,
            inventoryQuantity: Number(v.inventoryQuantity ?? 15),
            unit: v.unit || rootUnit,
            position: i,
            availableForSale: true,
            selectedOptions: [
              {
                name: "পরিমাণ",
                value: variantTitle,
              },
            ],
          };

          if (v.id) {
            await db
              .update(productVariants)
              .set(variantData)
              .where(eq(productVariants.id, v.id));
          } else {
            await db.insert(productVariants).values({
              id: crypto.randomUUID(),
              productId: id,
              ...variantData,
            });
          }
        }

        // Sync product_options table for this product
        await db
          .delete(productOptions)
          .where(eq(productOptions.productId, id));

        if (optionValues.length > 0) {
          await db.insert(productOptions).values({
            id: crypto.randomUUID(),
            productId: id,
            name: "পরিমাণ",
            position: 0,
            values: optionValues,
          });
        }
      } catch {
        // Ignored if json parse fails
      }
    }

    if (collectionId !== null) {
      await db
        .delete(productCollections)
        .where(eq(productCollections.productId, id));
      if (collectionId) {
        await db.insert(productCollections).values({
          productId: id,
          collectionId,
        });
      }
    }

    const imageFile = formData.get("image") as File | null;
    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const key = `products/${id}-${Date.now()}.${ext}`;
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        const imageUrl = await uploadObject({
          key,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });

        // Delete existing image or insert/update
        await db.delete(productImages).where(eq(productImages.productId, id));
        await db.insert(productImages).values({
          id: crypto.randomUUID(),
          productId: id,
          url: imageUrl,
          altText: title,
          width: 800,
          height: 800,
          position: 0,
        });
      } catch (uploadErr) {
        console.error(
          "Failed to upload updated product image to S3:",
          uploadErr,
        );
      }
    }

    revalidatePath("/admin/products");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "পণ্য আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function toggleProductAvailabilityAction(
  id: string,
  available: boolean,
) {
  try {
    await requireAdmin();
    await db
      .update(products)
      .set({ availableForSale: available, updatedAt: new Date() })
      .where(eq(products.id, id));

    revalidatePath("/admin/products");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "অ্যাকশন ব্যর্থ হয়েছে।" };
  }
}

export async function deleteProductAction(id: string) {
  try {
    await requireAdmin();
    await db.delete(products).where(eq(products.id, id));

    revalidatePath("/admin/products");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "পণ্য মোছা ব্যর্থ হয়েছে।" };
  }
}

export async function createCollectionAction(formData: FormData) {
  try {
    await requireAdmin();
    const title = (formData.get("title") as string)?.trim();
    const handle = (formData.get("handle") as string)?.trim();
    const description = (formData.get("description") as string)?.trim();
    const subtitle = (formData.get("subtitle") as string)?.trim() || null;
    let image = (formData.get("image") as string)?.trim() || "";
    const showOnHomepage = formData.get("showOnHomepage") === "true";
    const displayOrder = parseDisplayOrder(formData.get("displayOrder"));

    if (!title || !handle) {
      return { success: false, error: "ক্যাটাগরির শিরোনাম এবং হ্যান্ডেল প্রয়োজন।" };
    }

    const id = `col_${crypto.randomUUID().slice(0, 8)}`;

    const imageFile = formData.get("imageFile") as File | null;
    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const key = `collections/${id}-${Date.now()}.${ext}`;
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        image = await uploadObject({
          key,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });
      } catch (uploadErr) {
        console.error("Failed to upload collection image to S3:", uploadErr);
      }
    }

    await db.insert(collections).values({
      id,
      title,
      handle,
      description,
      subtitle,
      image,
      showOnHomepage,
      displayOrder,
    });

    revalidatePath("/admin/collections");
    revalidatePath("/", "layout");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: (err as Error).message || "ক্যাটাগরি তৈরি ব্যর্থ হয়েছে।" };
  }
}

export async function updateCollectionAction(formData: FormData) {
  try {
    await requireAdmin();
    const id = formData.get("id") as string;
    const title = (formData.get("title") as string)?.trim();
    const handle = (formData.get("handle") as string)?.trim();
    const description = (formData.get("description") as string)?.trim() || "";
    const subtitle = (formData.get("subtitle") as string)?.trim() || null;
    let image = (formData.get("image") as string)?.trim() || "";
    const showOnHomepage = formData.get("showOnHomepage") === "true";
    const displayOrder = parseDisplayOrder(formData.get("displayOrder"));

    if (!id || !title || !handle) {
      return { success: false, error: "আইডি, শিরোনাম এবং হ্যান্ডেল আবশ্যক।" };
    }

    const imageFile = formData.get("imageFile") as File | null;
    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const key = `collections/${id}-${Date.now()}.${ext}`;
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        image = await uploadObject({
          key,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });
      } catch (uploadErr) {
        console.error("Failed to upload updated collection image to S3:", uploadErr);
      }
    }

    const updateData: Record<string, unknown> = {
      title,
      handle,
      description,
      subtitle,
      showOnHomepage,
      displayOrder,
      updatedAt: new Date(),
    };

    if (image) {
      updateData.image = image;
    }

    await db
      .update(collections)
      .set(updateData)
      .where(eq(collections.id, id));

    revalidatePath("/admin/collections");
    revalidatePath("/", "layout");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: (err as Error).message || "ক্যাটাগরি আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function toggleCollectionHomepageAction(
  id: string,
  showOnHomepage: boolean,
) {
  try {
    await requireAdmin();
    await db
      .update(collections)
      .set({ showOnHomepage, updatedAt: new Date() })
      .where(eq(collections.id, id));

    revalidatePath("/admin/collections");
    revalidatePath("/", "layout");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function deleteCollectionAction(id: string) {
  try {
    await requireAdmin();
    await db.delete(collections).where(eq(collections.id, id));

    revalidatePath("/admin/collections");
    revalidatePath("/", "layout");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ক্যাটাগরি মোছা ব্যর্থ হয়েছে।" };
  }
}

export async function createBlogAction(formData: FormData) {
  try {
    await requireAdmin();
    const title = (formData.get("title") as string)?.trim();
    const slug = (formData.get("slug") as string)?.trim();
    const description = (formData.get("description") as string)?.trim() || "";
    const content = (formData.get("content") as string)?.trim() || "";
    const category =
      (formData.get("category") as string)?.trim() || "স্বাস্থ্য ও পুষ্টি";
    let coverImage = (formData.get("coverImage") as string)?.trim() || "";

    const imageFile = formData.get("imageFile") as File | null;
    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        coverImage = await uploadObject({
          key: `blogs/${slug || Date.now()}-${Date.now()}.${ext}`,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });
      } catch (uploadErr) {
        console.error("Failed to upload blog cover image:", uploadErr);
      }
    }

    if (!title || !slug) {
      return { success: false, error: "ব্লগ শিরোনাম এবং স্লাগ আবশ্যক।" };
    }

    const id = crypto.randomUUID();
    await db.insert(blogs).values({
      id,
      title,
      slug,
      description,
      content,
      category,
      coverImage,
      published: true,
    });

    revalidatePath("/admin/blog");
    revalidatePath("/blog");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্লগ তৈরি ব্যর্থ হয়েছে।" };
  }
}

export async function updateBlogAction(formData: FormData) {
  try {
    await requireAdmin();
    const id = formData.get("id") as string;
    const title = (formData.get("title") as string)?.trim();
    const slug = (formData.get("slug") as string)?.trim();
    const description = (formData.get("description") as string)?.trim() || "";
    const content = (formData.get("content") as string)?.trim() || "";
    const category =
      (formData.get("category") as string)?.trim() || "স্বাস্থ্য ও পুষ্টি";
    let coverImage = (formData.get("coverImage") as string)?.trim() || "";

    const imageFile = formData.get("imageFile") as File | null;
    if (imageFile && imageFile.size > 0) {
      try {
        const ext = imageFile.name.split(".").pop() || "webp";
        const buffer = Buffer.from(await imageFile.arrayBuffer());
        coverImage = await uploadObject({
          key: `blogs/${slug || id}-${Date.now()}.${ext}`,
          body: buffer,
          contentType: imageFile.type || "image/webp",
        });
      } catch (uploadErr) {
        console.error("Failed to upload blog cover image:", uploadErr);
      }
    }

    if (!id || !title || !slug) {
      return { success: false, error: "আইডি, শিরোনাম এবং স্লাগ আবশ্যক।" };
    }

    const updateBlogData: Record<string, unknown> = {
      title,
      slug,
      description,
      content,
      category,
      updatedAt: new Date(),
    };

    if (coverImage) {
      updateBlogData.coverImage = coverImage;
    }

    await db
      .update(blogs)
      .set(updateBlogData)
      .where(eq(blogs.id, id));

    revalidatePath("/admin/blog");
    revalidatePath("/blog");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্লগ আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function deleteBlogAction(id: string) {
  try {
    await requireAdmin();
    await db.delete(blogs).where(eq(blogs.id, id));

    revalidatePath("/admin/blog");
    revalidatePath("/blog");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্লগ মোছা ব্যর্থ হয়েছে।" };
  }
}

async function resolveBannerImage(formData: FormData): Promise<string> {
  let image = (formData.get("imageUrl") as string)?.trim() || "";
  const imageFile = formData.get("image") as File | null;

  if (imageFile && imageFile.size > 0) {
    const ext = imageFile.name.split(".").pop() || "webp";
    const key = `hero_banners/${crypto.randomUUID()}-${Date.now()}.${ext}`;
    const buffer = Buffer.from(await imageFile.arrayBuffer());
    image = await uploadObject({
      key,
      body: buffer,
      contentType: imageFile.type || "image/webp",
    });
  }

  return image;
}

export async function createHeroBannerAction(formData: FormData) {
  try {
    await requireAdmin();
    const title = (formData.get("title") as string)?.trim() || "";
    const highlight = (formData.get("highlight") as string)?.trim() || "";
    const subtitle = (formData.get("subtitle") as string)?.trim() || "";
    const link = (formData.get("link") as string)?.trim() || "/search";
    const image = await resolveBannerImage(formData);

    if (!image) {
      return { success: false, error: "ব্যানারের ছবি আবশ্যক।" };
    }

    await db.insert(heroBanners).values({
      id: crypto.randomUUID(),
      title,
      highlight,
      subtitle,
      link,
      image,
      active: true,
    });

    revalidatePath("/admin/banners");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্যানার তৈরি ব্যর্থ হয়েছে।" };
  }
}

export async function updateHeroBannerAction(formData: FormData) {
  try {
    await requireAdmin();
    const id = formData.get("id") as string;
    const title = (formData.get("title") as string)?.trim() || "";
    const highlight = (formData.get("highlight") as string)?.trim() || "";
    const subtitle = (formData.get("subtitle") as string)?.trim() || "";
    const link = (formData.get("link") as string)?.trim() || "/search";
    const image = await resolveBannerImage(formData);
    const accentColor =
      (formData.get("accentColor") as string)?.trim() || "text-amber-400";

    if (!id) {
      return { success: false, error: "ব্যানার আইডি প্রয়োজন।" };
    }

    await db
      .update(heroBanners)
      .set({
        title,
        highlight,
        subtitle,
        link,
        image: image || undefined,
        accentColor,
      })
      .where(eq(heroBanners.id, id));

    revalidatePath("/admin/banners");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্যানার আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function deleteHeroBannerAction(id: string) {
  try {
    await requireAdmin();
    await db.delete(heroBanners).where(eq(heroBanners.id, id));

    revalidatePath("/admin/banners");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "ব্যানার মোছা ব্যর্থ হয়েছে।" };
  }
}

export async function updateStoreSettingsAction(formData: FormData) {
  try {
    await requireAdmin();
    const storeName = (formData.get("storeName") as string)?.trim();
    const storePhone = (formData.get("storePhone") as string)?.trim();
    const whatsappNumber = (formData.get("whatsappNumber") as string)?.trim();
    const storeEmail = (formData.get("storeEmail") as string)?.trim();
    const storeAddress = (formData.get("storeAddress") as string)?.trim();
    const insideDhakaFee = Number(formData.get("insideDhakaFee") || 60);
    const outsideDhakaFee = Number(formData.get("outsideDhakaFee") || 120);
    const freeShippingMinAmount = Number(
      formData.get("freeShippingMinAmount") || 1500,
    );

    await db
      .insert(storeSettings)
      .values({
        id: "default",
        storeName,
        storePhone,
        whatsappNumber,
        storeEmail,
        storeAddress,
        insideDhakaFee,
        outsideDhakaFee,
        freeShippingMinAmount,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: storeSettings.id,
        set: {
          storeName,
          storePhone,
          whatsappNumber,
          storeEmail,
          storeAddress,
          insideDhakaFee,
          outsideDhakaFee,
          freeShippingMinAmount,
          updatedAt: new Date(),
        },
      });

    revalidatePath("/admin/settings");
    revalidatePath("/");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "সেটিংস আপডেট ব্যর্থ হয়েছে।" };
  }
}

export async function createCouponAction(data: {
  code: string;
  discountType: string;
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
}) {
  try {
    await requireAdmin();
    const code = data.code?.trim().toUpperCase();
    if (!code) {
      return { success: false, error: "কুপন কোড আবশ্যক।" };
    }

    const [newCoupon] = await db
      .insert(coupons)
      .values({
        code,
        discountType: data.discountType || "percentage",
        discountValue: Number(data.discountValue) || 0,
        minOrderAmount: Number(data.minOrderAmount) || 0,
        maxDiscountAmount: data.maxDiscountAmount
          ? Number(data.maxDiscountAmount)
          : null,
        usageLimit: data.usageLimit ? Number(data.usageLimit) : null,
        isActive: true,
      })
      .returning();

    revalidatePath("/admin/coupons");
    return { success: true, error: "", coupon: newCoupon };
  } catch (err: unknown) {
    return { success: false, error: err.message || "কুপন তৈরি ব্যর্থ হয়েছে।" };
  }
}

export async function toggleCouponActiveAction(id: string, isActive: boolean) {
  try {
    await requireAdmin();
    await db.update(coupons).set({ isActive }).where(eq(coupons.id, id));

    revalidatePath("/admin/coupons");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return {
      success: false,
      error: err.message || "কুপন স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।",
    };
  }
}

export async function deleteCouponAction(id: string) {
  try {
    await requireAdmin();
    await db.delete(coupons).where(eq(coupons.id, id));
    revalidatePath("/admin/coupons");
    return { success: true, error: "" };
  } catch (err: unknown) {
    return { success: false, error: err.message || "কুপন মুছে ফেলা ব্যর্থ হয়েছে।" };
  }
}
