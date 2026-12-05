'use server';

import { revalidateTag } from 'next/cache';
import { mutate } from '@/lib/vendure/api';
import { CreateMyProductMutation, UpdateMyProductMutation, UpdateMyProductVariantMutation, UploadVendorFileMutation, DeleteMyProductMutation, TagProductWithVariantOffersMutation, UpdateMyVariantOffersMutation } from '@/lib/vendure/vendor-product-mutations';
import { priceToSubunit } from '@/lib/format';

export async function createProductAction(prevState: any, formData: FormData) {
    const name = (formData.get('name') as string) || '';
    const description = (formData.get('description') as string) || (formData.get('shortDescription') as string) || name || 'Description de l\'article';
    const shortDescription = (formData.get('shortDescription') as string) || description;
    const price = priceToSubunit(parseInt(formData.get('price') as string) || 0);
    const stock = parseInt(formData.get('stock') as string) || 0;
    const sku = (formData.get('sku') as string) || undefined;
    const weight = formData.get('weight') ? parseFloat(formData.get('weight') as string) : undefined;
    const width = formData.get('width') ? parseFloat(formData.get('width') as string) : undefined;
    const height = formData.get('height') ? parseFloat(formData.get('height') as string) : undefined;
    const enabled = formData.get('enabled') === 'true';

    const categoryRaw = formData.get('category') as string;
    let collectionIds: string[] = [];
    if (categoryRaw) {
        if (categoryRaw.startsWith('[')) {
            try {
                collectionIds = JSON.parse(categoryRaw);
            } catch (e) {
                collectionIds = [categoryRaw];
            }
        } else {
            collectionIds = [categoryRaw];
        }
    }
    const assetIds = JSON.parse(formData.get('assetIds') as string || '[]');
    const featuredAssetId = formData.get('featuredAssetId') as string || null;
    const facetValueIds = JSON.parse(formData.get('facetValueIds') as string || '[]');
    const onPromotion = formData.get('onPromotion') === 'true';
    const promotionalPrice = priceToSubunit(parseInt(formData.get('promotionalPrice') as string) || 0);

    const deliveryTimeValue = formData.get('deliveryTimeValue') ? parseInt(formData.get('deliveryTimeValue') as string) : 2;
    const deliveryTimeUnit = (formData.get('deliveryTimeUnit') as string) || 'h';
    const condition = (formData.get('condition') as string) || 'NEW';
    const isDraft = formData.get('isDraft') === 'true';
    const approvalStatus = (formData.get('approvalStatus') as string) || (isDraft ? 'draft' : 'pending');
    const proposedCategoryName = (formData.get('proposedCategoryName') as string) || undefined;
    const proposedParentCollectionId = (formData.get('proposedParentCollectionId') as string) || undefined;

    // Multi-variants & Option Groups parsing
    const rawOptionGroups = formData.get('optionGroups') as string;
    let optionGroups: any[] | undefined = undefined;
    if (rawOptionGroups) {
        try {
            const parsed = JSON.parse(rawOptionGroups);
            if (Array.isArray(parsed) && parsed.length > 0) {
                optionGroups = parsed;
            }
        } catch (e) {}
    }

    const rawVariants = formData.get('variants') as string;
    let variants: any[] | undefined = undefined;
    if (rawVariants) {
        try {
            const parsed = JSON.parse(rawVariants);
            if (Array.isArray(parsed) && parsed.length > 0) {
                variants = parsed.map((v: any) => ({
                    name: v.name,
                    sku: v.sku || undefined,
                    price: priceToSubunit(parseInt(v.price) || 0),
                    stock: parseInt(v.stock) || 0,
                    onPromotion: v.onPromotion === true,
                    promotionalPrice: v.onPromotion ? priceToSubunit(parseInt(v.promotionalPrice) || 0) : undefined,
                    featuredAssetId: v.featuredAssetId || undefined,
                    optionCodes: Array.isArray(v.optionCodes) ? v.optionCodes : undefined,
                }));
            }
        } catch (e) {}
    }

    const draftId = formData.get('draftId') as string;

    try {
        console.log(`[ACTION] Creating product: ${name} (isDraft: ${isDraft})`);
        const { data } = await mutate(CreateMyProductMutation, {
            input: {
                name: name || (isDraft ? 'Brouillon sans titre' : 'Nouvel article'),
                description,
                shortDescription,
                price,
                stock,
                sku,
                weight,
                width,
                height,
                enabled,
                collectionIds,
                facetValueIds,
                assetIds,
                featuredAssetId: featuredAssetId || assetIds[0],
                onPromotion,
                promotionalPrice: onPromotion ? promotionalPrice : undefined,
                optionGroups,
                variants,
                deliveryTimeValue,
                deliveryTimeUnit,
                condition,
                isDraft,
                approvalStatus,
                ...(draftId && draftId.trim() !== '' && draftId !== 'undefined' && draftId !== 'null' ? { draftId } : {}),
                ...(proposedCategoryName ? { proposedCategoryName } : {}),
                ...(proposedParentCollectionId ? { proposedParentCollectionId } : {}),
            },
        } as any, { useAuthToken: true });

        const createdProduct = (data as any)?.createMyProduct;
        console.log(`[ACTION] Product created successfully: ${createdProduct?.id}`);

        // ONLY delete the previous draft AFTER the new product has been successfully created in DB!
        // This prevents deleting the vendor's draft when validation or server errors occur.
        if (draftId && draftId.trim() !== '' && draftId !== 'undefined' && draftId !== 'null' && createdProduct?.id && createdProduct.id !== draftId) {
            try {
                console.log(`[ACTION] Cleaning up replaced draft ${draftId}...`);
                await mutate(DeleteMyProductMutation, { id: draftId }, { useAuthToken: true });
            } catch (delErr) {
                console.warn(`[ACTION] Could not delete previous draft ${draftId}:`, delErr);
            }
        }

        return { success: true, product: createdProduct };
    } catch (e: any) {
        console.error(`[ACTION] Error creating product: ${e.message}`);
        return { success: false, error: e.message };
    }
}

export async function updateProductAction(prevState: any, formData: FormData) {
    const id = formData.get('id') as string;
    const variantId = formData.get('variantId') as string;
    const name = formData.get('name') as string;
    const description = formData.get('description') as string;
    const shortDescription = formData.get('shortDescription') as string;
    const price = formData.get('price') ? priceToSubunit(parseInt(formData.get('price') as string)) : undefined;
    const stock = formData.get('stock') ? parseInt(formData.get('stock') as string) : undefined;
    const sku = (formData.get('sku') as string) || undefined;
    const weight = formData.get('weight') ? parseFloat(formData.get('weight') as string) : undefined;
    const width = formData.get('width') ? parseFloat(formData.get('width') as string) : undefined;
    const height = formData.get('height') ? parseFloat(formData.get('height') as string) : undefined;
    const categoryRaw = formData.get('category') as string;
    let collectionIds: string[] = [];
    if (categoryRaw) {
        if (categoryRaw.startsWith('[')) {
            try {
                collectionIds = JSON.parse(categoryRaw);
            } catch (e) {
                collectionIds = [categoryRaw];
            }
        } else {
            collectionIds = [categoryRaw];
        }
    }
    const enabled = formData.get('enabled') === 'true';
    const assetIds = JSON.parse(formData.get('assetIds') as string || '[]');
    const featuredAssetId = formData.get('featuredAssetId') as string || null;
    const facetValueIds = JSON.parse(formData.get('facetValueIds') as string || '[]');
    const onPromotion = formData.get('onPromotion') === 'true';
    const promotionalPrice = priceToSubunit(parseInt(formData.get('promotionalPrice') as string) || 0);

    const deliveryTimeValue = formData.get('deliveryTimeValue') ? parseInt(formData.get('deliveryTimeValue') as string) : undefined;
    const deliveryTimeUnit = formData.get('deliveryTimeUnit') as string || undefined;
    const condition = formData.get('condition') as string || undefined;
    const proposedCategoryName = (formData.get('proposedCategoryName') as string) || undefined;
    const proposedParentCollectionId = (formData.get('proposedParentCollectionId') as string) || undefined;

    // Multi-variants parsing
    const rawVariants = formData.get('variants') as string;
    let variants: any[] | undefined = undefined;
    if (rawVariants) {
        try {
            const parsed = JSON.parse(rawVariants);
            if (Array.isArray(parsed) && parsed.length > 0) {
                variants = parsed.map((v: any) => ({
                    id: v.id && !String(v.id).startsWith('new_') ? v.id : undefined,
                    name: v.name,
                    sku: v.sku || undefined,
                    price: priceToSubunit(parseInt(v.price) || 0),
                    stock: parseInt(v.stock) || 0,
                    onPromotion: v.onPromotion === true,
                    promotionalPrice: v.onPromotion ? priceToSubunit(parseInt(v.promotionalPrice) || 0) : undefined,
                    featuredAssetId: v.featuredAssetId || undefined,
                }));
            }
        } catch (e) {}
    }

    try {
        await mutate(UpdateMyProductMutation, {
            id,
            input: {
                name,
                description,
                shortDescription,
                collectionIds,
                facetValueIds,
                assetIds,
                featuredAssetId: featuredAssetId || assetIds[0],
                enabled,
                sku,
                weight,
                width,
                height,
                variants,
                deliveryTimeValue,
                deliveryTimeUnit,
                condition,
                ...(proposedCategoryName ? { proposedCategoryName } : {}),
                ...(proposedParentCollectionId ? { proposedParentCollectionId } : {}),
            },
        } as any, { useAuthToken: true });

        if (variantId && (price !== undefined || stock !== undefined || sku !== undefined || onPromotion !== undefined || promotionalPrice !== undefined)) {
            await mutate(UpdateMyProductVariantMutation, {
                input: {
                    id: variantId,
                    price,
                    stock,
                    sku,
                    onPromotion,
                    promotionalPrice: onPromotion ? promotionalPrice : undefined,
                },
            } as any, { useAuthToken: true });
        }

        // revalidateTag('vendor-products');
        return { success: true };
    } catch (e: any) {
        return { success: false, error: e.message };
    }
}

export async function deleteProductAction(id: string) {
    try {
        await mutate(DeleteMyProductMutation, {
            id,
        } as any, { useAuthToken: true });

        revalidateTag('vendor-products', 'max');
        return { success: true };
    } catch (e: any) {
        return { success: false, error: e.message };
    }
}

export async function updateMyVariantOffersAction(offers: any[]) {
    try {
        const formattedOffers = offers.map(off => ({
            variantId: off.variantId,
            price: priceToSubunit(parseInt(off.price) || 0),
            stock: parseInt(off.stock) || 0,
            sku: off.sku || undefined,
            onPromotion: off.onPromotion === true,
            promotionalPrice: off.onPromotion ? priceToSubunit(parseInt(off.promotionalPrice) || 0) : undefined,
            featuredAssetId: off.featuredAssetId || undefined,
            deliveryTimeValue: off.deliveryTimeValue ? parseInt(off.deliveryTimeValue) : undefined,
            deliveryTimeUnit: off.deliveryTimeUnit || undefined,
            condition: off.condition || undefined,
        }));

        await mutate(UpdateMyVariantOffersMutation, {
            offers: formattedOffers,
        }, { useAuthToken: true });

        revalidateTag('vendor-products', 'max');
        return { success: true };
    } catch (e: any) {
        console.error('[ACTION] Error updating variant offers:', e);
        return { success: false, error: e.message };
    }
}

export async function uploadFileAction(formData: FormData) {
    const file = formData.get('file') as File;
    if (!file) return { success: false, error: 'No file provided' };

    try {
        const { data } = await mutate(UploadVendorFileMutation, {
            file: file,
        }, { useAuthToken: true });
        return { success: true, asset: data.uploadVendorFile };
    } catch (e: any) {
        console.error('Upload Error:', e);
        return { success: false, error: e.message };
    }
}

export async function tagProductWithVariantOffersAction(input: any) {
    try {
        const { data } = await mutate(TagProductWithVariantOffersMutation, {
            input,
        }, { useAuthToken: true });

        revalidateTag('vendor-products', 'max');
        return { success: true, offers: (data as any)?.tagProductWithVariantOffers };
    } catch (e: any) {
        console.error('[ACTION] Error tagging product with variant offers:', e.message);
        return { success: false, error: e.message };
    }
}




/**
 * Server Action: fetch the option groups visible to the logged-in vendor.
 * The auth cookie is httpOnly, so it can only be read server-side. Client components
 * must therefore go through this action to get VENDOR-scoped groups (and shared ones).
 */
export async function getMyOptionGroupsAction(collectionId?: string) {
    try {
        const { query } = await import('@/lib/vendure/api');
        const res = await query(
            `query GetGlobalOptionGroups($collectionId: ID, $includeVendorScope: Boolean) {
                getGlobalOptionGroups(collectionId: $collectionId, includeVendorScope: $includeVendorScope) {
                    id code name scope moderationStatus
                    options { id code name scope moderationStatus }
                }
            }`,
            { collectionId: collectionId || undefined, includeVendorScope: true },
            { useAuthToken: true },
        );
        return { success: true, groups: (res.data as any)?.getGlobalOptionGroups || [] };
    } catch (e: any) {
        return { success: false, groups: [], error: e.message };
    }
}
