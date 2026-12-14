import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { GET_COLLECTIONS, GET_CMS_COLLECTIONS_TREE, ADMIN_SYNC_PRODUCT_VARIANT_NAMES } from './queries';
import { AIProductAssistantModal } from './ai-product-assistant-modal';
import { CategoryTreeSelector, expandIdsWithAncestors } from './category-tree-selector';
import { CategoryProposalBanner } from './category-proposal-banner';
import { OptionGovernanceComponent } from './option-governance';
import { AhizanAIChatDrawer } from './ai-chat-drawer';

// --- Interfaces ---
export interface SellerOfferItem {
    id: string;
    createdAt?: string;
    price: number;
    stock: number;
    sku?: string;
    onPromotion?: boolean;
    promotionalPrice?: number;
    deliveryTimeValue?: number;
    deliveryTimeUnit?: string;
    condition?: string;
    status?: string;
    rejectionReason?: string;
    vendor?: {
        id: string;
        name: string;
        status?: string;
        logo?: { preview: string };
    };
    productVariant?: {
        id: string;
        name?: string;
        sku?: string;
    };
}

export interface VariantItem {
    id: string;
    name?: string;
    sku?: string;
    price: number;
    priceWithTax?: number;
    currencyCode?: string;
    stockOnHand?: number;
    stockLevel?: string;
    featuredAsset?: { id?: string; preview: string };
    channels?: Array<{ id: string; code?: string; token?: string }>;
    vendor?: {
        id: string;
        name: string;
        status?: string;
        logo?: { preview?: string };
    };
    customFields?: {
        onPromotion?: boolean;
        promotionalPrice?: number;
        compareAtPrice?: number;
        offerStatus?: string;
    };
    options?: Array<{
        id: string;
        code: string;
        name?: string;
        group?: { id?: string; name: string; code?: string };
    }>;
    sellerOffers?: SellerOfferItem[];
}

export interface MarketplaceProduct {
    id: string;
    createdAt: string;
    updatedAt?: string;
    name: string;
    slug: string;
    enabled: boolean;
    description?: string;
    featuredAsset?: { id?: string; preview: string };
    assets?: Array<{ id: string; preview: string }>;
    collections?: Array<{ id: string; name: string; slug?: string }>;
    channels?: Array<{ id: string; code?: string; token?: string }>;
    sellerOffers?: SellerOfferItem[];
    customFields?: {
        vendor?: {
            id: string;
            name: string;
            status: string;
            zone?: string;
            logo?: { preview: string };
        };
        approvalStatus?: string;
        rejectionReason?: string;
        shortDescription?: string;
    };
    variants: VariantItem[];
    optionGroups?: Array<{
        id: string;
        name: string;
        code: string;
        options: Array<{ id: string; name: string; code: string }>;
    }>;
}

// --- GraphQL Queries & Mutations ---
const GET_MARKETPLACE_PRODUCTS = `
    query GetMarketplaceProducts($filter: AdminMarketplaceProductsFilterInput) {
        adminMarketplaceProducts(filter: $filter) {
            items {
                id
                createdAt
                updatedAt
                name
                slug
                enabled
                description
                featuredAsset {
                    id
                    preview
                }
                assets {
                    id
                    preview
                }
                collections {
                    id
                    name
                    slug
                }
                channels {
                    id
                    code
                    token
                }
                sellerOffers {
                    id
                    price
                    stock
                    sku
                    onPromotion
                    promotionalPrice
                    status
                    rejectionReason
                    featuredAssetId
                    featuredAsset {
                        id
                        preview
                    }
                    productVariant {
                        id
                        name
                        sku
                        featuredAsset {
                            id
                            preview
                        }
                        options {
                            id
                            name
                            code
                            group {
                                id
                                name
                                code
                            }
                        }
                    }
                    vendor {
                        id
                        name
                        status
                        logo {
                            preview
                        }
                    }
                }
                optionGroups {
                    id
                    name
                    code
                    options {
                        id
                        name
                        code
                    }
                }
                customFields {
                    vendor {
                        id
                        name
                        status
                        zone
                        logo {
                            preview
                        }
                    }
                    approvalStatus
                    rejectionReason
                    shortDescription
                }
                variants {
                    id
                    name
                    sku
                    price
                    currencyCode
                    stockLevel
                    stockOnHand
                    featuredAsset {
                        id
                        preview
                    }
                    channels {
                        id
                        code
                        token
                    }
                    vendor {
                        id
                        name
                        status
                        logo {
                            preview
                        }
                    }
                    sellerOffers {
                        id
                        price
                        stock
                        sku
                        status
                        onPromotion
                        promotionalPrice
                        rejectionReason
                        featuredAssetId
                        featuredAsset {
                            id
                            preview
                        }
                        vendor {
                            id
                            name
                        }
                    }
                    options {
                        id
                        name
                        code
                        group {
                            id
                            name
                            code
                        }
                    }
                    customFields {
                        onPromotion
                        promotionalPrice
                        compareAtPrice
                        offerStatus
                    }
                }
            }
            totalItems
        }
    }
`;

const GET_VENDORS_LIST = `
    query GetVendorsList {
        vendors(options: { take: 500 }) {
            items {
                id
                name
                status
                zone
                type
                channel {
                    id
                    code
                    token
                }
                logo {
                    preview
                }
            }
        }
    }
`;

const GET_GLOBAL_SETTINGS = `
    query GetGlobalSettings {
        globalSettings {
            customFields {
                minimumMarketplacePrice
                minimumMarketplaceStock
                whatsappNumber
            }
        }
    }
`;

const UPDATE_GLOBAL_SETTINGS = `
    mutation UpdateGlobalSettings($input: UpdateGlobalSettingsInput!) {
        updateGlobalSettings(input: $input) {
            ... on GlobalSettings {
                id
                customFields {
                    minimumMarketplacePrice
                    minimumMarketplaceStock
                    whatsappNumber
                }
            }
        }
    }
`;

const UPDATE_PRODUCT_APPROVAL = `
    mutation UpdateProductApproval($input: UpdateProductInput!) {
        updateProduct(input: $input) {
            id
            enabled
            customFields {
                approvalStatus
                rejectionReason
            }
        }
    }
`;

const ADMIN_DELETE_PRODUCT = `
    mutation AdminDeleteProduct($id: ID!) {
        adminDeleteProduct(id: $id) {
            result
            message
        }
    }
`;

const ADMIN_DELETE_SELLER_OFFER = `
    mutation AdminDeleteSellerOffer($offerId: ID!) {
        adminDeleteSellerOffer(offerId: $offerId)
    }
`;

const ADMIN_DELETE_PRODUCT_VARIANT = `
    mutation AdminDeleteProductVariant($variantId: ID!) {
        adminDeleteProductVariant(variantId: $variantId) {
            result
            message
        }
    }
`;

const CREATE_OFFICIAL_VARIANT = `
    mutation CreateOfficialVariant($input: CreateOfficialVariantInput!) {
        createOfficialVariant(input: $input) {
            id
            name
            sku
            price
            featuredAsset {
                id
                preview
            }
        }
    }
`;

const ADMIN_UPDATE_PRODUCT = `
    mutation AdminUpdateProduct($id: ID!, $input: UpdateVendorProductInput!) {
        adminUpdateProduct(id: $id, input: $input) {
            id
            name
            slug
            enabled
            featuredAsset {
                id
                preview
            }
            assets {
                id
                preview
            }
        }
    }
`;

const REASSIGN_VARIANT_TO_PRODUCT = `
    mutation ReassignVariantToProduct($variantId: ID!, $targetProductId: ID!, $approveOffer: Boolean) {
        reassignVariantToProduct(variantId: $variantId, targetProductId: $targetProductId, approveOffer: $approveOffer) {
            id
            name
            sku
            product {
                id
                name
            }
        }
    }
`;

const REASSIGN_OFFER_TO_TARGET_VARIANT = `
    mutation ReassignOfferToTargetVariant($sourceOfferId: ID!, $targetVariantId: ID!, $deleteSourceVariantIfEmpty: Boolean) {
        reassignOfferToTargetVariant(sourceOfferId: $sourceOfferId, targetVariantId: $targetVariantId, deleteSourceVariantIfEmpty: $deleteSourceVariantIfEmpty) {
            id
            price
            stock
            status
            productVariant {
                id
                name
            }
        }
    }
`;

const MERGE_VARIANT_INTO_TARGET_VARIANT = `
    mutation MergeVariantIntoTargetVariant($sourceVariantId: ID!, $targetVariantId: ID!) {
        mergeVariantIntoTargetVariant(sourceVariantId: $sourceVariantId, targetVariantId: $targetVariantId) {
            id
            name
            sku
            enabled
        }
    }
`;

const CREATE_OFFICIAL_PRODUCT_FROM_VARIANT = `
    mutation CreateOfficialProductFromVariant(
        $variantId: ID!
        $name: String!
        $slug: String
        $shortDescription: String
        $description: String
        $officialSku: String
        $ean: String
        $collectionIds: [ID!]
        $facetValueIds: [ID!]
        $approveOffer: Boolean
    ) {
        createOfficialProductFromVariant(
            variantId: $variantId
            name: $name
            slug: $slug
            shortDescription: $shortDescription
            description: $description
            officialSku: $officialSku
            ean: $ean
            collectionIds: $collectionIds
            facetValueIds: $facetValueIds
            approveOffer: $approveOffer
        ) {
            id
            name
        }
    }
`;

const SEARCH_OFFICIAL_PRODUCTS = `
    query SearchOfficialProducts($term: String, $take: Int) {
        searchOfficialProducts(term: $term, take: $take) {
            items {
                id
                name
                slug
                featuredAsset {
                    preview
                }
                collections {
                    id
                    name
                }
                variants {
                    id
                    name
                    sku
                }
            }
            totalItems
        }
    }
`;

const GET_SELLER_OFFERS_FOR_PRODUCT = `
    query GetSellerOffersForProduct($productId: ID!) {
        sellerOffersForProduct(productId: $productId) {
            id
            price
            stock
            sku
            deliveryTimeValue
            deliveryTimeUnit
            condition
            onPromotion
            promotionalPrice
            featuredAssetId
            featuredAsset {
                id
                preview
            }
            status
            rejectionReason
            vendor {
                id
                name
                logo {
                    preview
                }
            }
            productVariant {
                id
                name
                sku
                featuredAsset {
                    id
                    preview
                }
                options {
                    id
                    name
                    code
                    group {
                        id
                        name
                        code
                    }
                }
            }
        }
    }
`;

const ADMIN_CONFIGURE_VARIANT_OPTIONS = `
    mutation AdminConfigureVariantOptions($variantId: ID!, $options: [VariantOptionConfigInput!]!) {
        adminConfigureVariantOptions(variantId: $variantId, options: $options) {
            id
            name
            sku
            options {
                id
                name
                code
                group {
                    id
                    name
                    code
                }
            }
        }
    }
`;

const ADMIN_REVIEW_SELLER_OFFER = `
    mutation AdminReviewSellerOffer($id: ID!, $status: String!, $rejectionReason: String) {
        adminReviewSellerOffer(id: $id, status: $status, rejectionReason: $rejectionReason) {
            id
            status
            rejectionReason
        }
    }
`;

const ADMIN_REVIEW_PRODUCT = `
    mutation AdminReviewProduct(
        $id: ID!
        $status: String!
        $rejectionReason: String
        $convertToOfficialCatalog: Boolean
        $name: String
        $slug: String
        $shortDescription: String
        $description: String
        $officialSku: String
        $ean: String
        $collectionIds: [ID!]
        $facetValueIds: [ID!]
        $approveVendorOffer: Boolean
        $optionGroups: [OptionGroupInput!]
        $variantsMatrix: [AdminVariantMatrixInput!]
        $selectedImages: [AdminReviewProductImageInput!]
    ) {
        adminReviewProduct(
            id: $id
            status: $status
            rejectionReason: $rejectionReason
            convertToOfficialCatalog: $convertToOfficialCatalog
            name: $name
            slug: $slug
            shortDescription: $shortDescription
            description: $description
            officialSku: $officialSku
            ean: $ean
            collectionIds: $collectionIds
            facetValueIds: $facetValueIds
            approveVendorOffer: $approveVendorOffer
            optionGroups: $optionGroups
            variantsMatrix: $variantsMatrix
            selectedImages: $selectedImages
        ) {
            id
            enabled
            customFields {
                approvalStatus
                rejectionReason
            }
        }
    }
`;

const GET_FACETS = `
    query GetFacets {
        facets(options: { take: 100 }) {
            items {
                id
                name
                code
                values {
                    id
                    name
                    code
                }
            }
        }
    }
`;

// Helper GraphQL Fetcher
async function fetchGraphQL(query: string, variables?: any) {
    const response = await fetch('/admin-api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`HTTP ${response.status}: ${text.substring(0, 200)}`);
    }

    const json = await response.json();
    if (json.errors) throw new Error(json.errors[0].message);
    return json.data;
}

// Helper Multi-Part File Uploader
async function uploadAssetFile(file: File): Promise<{ id: string; preview: string }> {
    const formData = new FormData();
    formData.append('operations', JSON.stringify({
        query: `mutation UploadVendorFile($file: Upload!) { uploadVendorFile(file: $file) { id preview } }`,
        variables: { file: null }
    }));
    formData.append('map', JSON.stringify({ '0': ['variables.file'] }));
    formData.append('0', file);

    const response = await fetch('/admin-api', {
        method: 'POST',
        credentials: 'include',
        body: formData,
    });
    const json = await response.json();
    if (json.errors) throw new Error(json.errors[0].message);
    return json.data.uploadVendorFile;
}

// Interactive Image Cropper Modal for Superadmin
interface AdminImageCropModalProps {
    imageSrc: string;
    file: File;
    onClose: () => void;
    onCropComplete: (file: File) => void;
    onSkip: (file: File) => void;
}

function AdminImageCropModal({ imageSrc, file, onClose, onCropComplete, onSkip }: AdminImageCropModalProps) {
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const imgRef = React.useRef<HTMLImageElement>(null);

    const handleMouseDown = (e: React.MouseEvent) => {
        setIsDragging(true);
        setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging) return;
        setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    };

    const handleMouseUp = () => setIsDragging(false);

    const handleApplyCrop = () => {
        const image = imgRef.current;
        if (!image) return onSkip(file);

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return onSkip(file);

        const targetSize = 800;
        canvas.width = targetSize;
        canvas.height = targetSize;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetSize, targetSize);

        ctx.save();
        ctx.translate(targetSize / 2, targetSize / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(zoom, zoom);

        const aspect = (image.naturalWidth || 800) / (image.naturalHeight || 800);
        let drawWidth = targetSize;
        let drawHeight = targetSize;
        if (aspect > 1) {
            drawHeight = targetSize / aspect;
        } else {
            drawWidth = targetSize * aspect;
        }

        ctx.drawImage(
            image,
            -drawWidth / 2 + pan.x / zoom,
            -drawHeight / 2 + pan.y / zoom,
            drawWidth,
            drawHeight
        );
        ctx.restore();

        canvas.toBlob((blob) => {
            if (!blob) return onSkip(file);
            const croppedFile = new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() });
            onCropComplete(croppedFile);
        }, 'image/jpeg', 0.92);
    };

    return (
        <div style={{ position: 'fixed', inset: 0, zIndex: 99999, background: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
            <div style={{ background: '#ffffff', borderRadius: '16px', maxWidth: '520px', width: '100%', overflow: 'hidden', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>✂️ Rognage &amp; Cadrage de l'Image</h3>
                    <button type="button" onClick={onClose} style={{ border: 'none', background: 'transparent', fontSize: '18px', cursor: 'pointer', color: '#64748b' }}>✕</button>
                </div>

                <div style={{ padding: '20px', background: '#f1f5f9', display: 'flex', justifyContent: 'center', alignItems: 'center', userSelect: 'none' }}>
                    <div
                        onMouseDown={handleMouseDown}
                        onMouseMove={handleMouseMove}
                        onMouseUp={handleMouseUp}
                        onMouseLeave={handleMouseUp}
                        style={{ width: '320px', height: '320px', overflow: 'hidden', position: 'relative', border: '2px dashed #0284c7', borderRadius: '12px', cursor: isDragging ? 'grabbing' : 'grab', background: '#ffffff', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}
                    >
                        <img
                            ref={imgRef}
                            src={imageSrc}
                            alt="Crop Preview"
                            style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'contain',
                                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                                transition: isDragging ? 'none' : 'transform 0.1s ease-out',
                                pointerEvents: 'none'
                            }}
                        />
                    </div>
                </div>

                <div style={{ padding: '16px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'grid', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#64748b', width: '60px' }}>Zoom:</span>
                        <input
                            type="range"
                            min="0.2"
                            max="5.0"
                            step="0.05"
                            value={zoom}
                            onChange={e => setZoom(parseFloat(e.target.value))}
                            style={{ flex: 1 }}
                        />
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>{Math.round(zoom * 100)}%</span>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                        <button
                            type="button"
                            onClick={() => setRotation(r => (r - 90) % 360)}
                            style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                        >
                            🔄 -90°
                        </button>
                        <button
                            type="button"
                            onClick={() => setRotation(r => (r + 90) % 360)}
                            style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                        >
                            🔄 +90°
                        </button>
                        <button
                            type="button"
                            onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); setRotation(0); }}
                            style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                        >
                            Réinitialiser
                        </button>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginTop: '4px' }}>
                        <button
                            type="button"
                            onClick={() => onSkip(file)}
                            style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                        >
                            Conserver sans rogner
                        </button>
                        <button
                            type="button"
                            onClick={handleApplyCrop}
                            style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#2563eb', color: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                        >
                            Appliquer le rognage
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

interface SearchableVendorFilterProps {
    vendors: any[];
    selectedVendor: string;
    onChange: (vendorId: string) => void;
    vendorProductCounts: Record<string, number>;
    officialCount: number;
}

function SearchableVendorFilter({
    vendors,
    selectedVendor,
    onChange,
    vendorProductCounts,
    officialCount,
}: SearchableVendorFilterProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const dropdownRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const selectedVendorObj = vendors.find(v => String(v.id) === String(selectedVendor));
    const isOfficialSelected = selectedVendor === 'ahizan_official';
    const isAllSelected = selectedVendor === 'all';

    const filteredVendors = useMemo(() => {
        if (!searchTerm.trim()) return vendors;
        const term = searchTerm.toLowerCase();
        return vendors.filter(v => 
            v.name?.toLowerCase().includes(term) ||
            String(v.id).includes(term) ||
            v.zone?.toLowerCase().includes(term)
        );
    }, [vendors, searchTerm]);

    return (
        <div ref={dropdownRef} style={{ position: 'relative', minWidth: '240px', flex: '1 1 240px', maxWidth: '380px' }}>
            {/* Trigger Button */}
            <div
                onClick={() => setIsOpen(prev => !prev)}
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: isOpen ? '1.5px solid #2563eb' : (isAllSelected ? '1px solid #cbd5e1' : '1.5px solid #3b82f6'),
                    background: isAllSelected ? '#f8fafc' : '#eff6ff',
                    cursor: 'pointer',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: isAllSelected ? '#334155' : '#1e40af',
                    boxShadow: isOpen ? '0 0 0 3px rgba(37,99,235,0.1)' : '0 1px 2px rgba(0,0,0,0.03)',
                    transition: 'all 0.15s ease',
                    userSelect: 'none',
                    minHeight: '36px',
                    boxSizing: 'border-box',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                    {isOfficialSelected ? (
                        <>
                            <span style={{ fontSize: '14px' }}>🏛️</span>
                            <span style={{ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', fontWeight: 700 }}>
                                Catalogue Officiel Ahizan
                            </span>
                            <span style={{ fontSize: '10px', background: '#dbeafe', color: '#1e40af', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>
                                {officialCount}
                            </span>
                        </>
                    ) : selectedVendorObj ? (
                        <>
                            {selectedVendorObj.logo?.preview ? (
                                <img
                                    src={selectedVendorObj.logo.preview}
                                    alt=""
                                    style={{ width: '20px', height: '20px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                                />
                            ) : (
                                <span style={{ fontSize: '14px' }}>🏪</span>
                            )}
                            <span style={{ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', fontWeight: 700 }}>
                                {selectedVendorObj.name}
                            </span>
                            <span style={{ fontSize: '10px', background: '#dbeafe', color: '#1e40af', padding: '1px 5px', borderRadius: '4px', fontWeight: 800, flexShrink: 0 }}>
                                #{selectedVendorObj.id}
                            </span>
                            {vendorProductCounts[selectedVendorObj.id] !== undefined && (
                                <span style={{ fontSize: '10px', background: '#dcfce7', color: '#15803d', padding: '1px 5px', borderRadius: '4px', fontWeight: 700, flexShrink: 0 }}>
                                    {vendorProductCounts[selectedVendorObj.id]} art.
                                </span>
                            )}
                        </>
                    ) : (
                        <>
                            <span style={{ fontSize: '14px' }}>🏪</span>
                            <span style={{ color: '#475569', fontWeight: 600 }}>Toutes les boutiques ({vendors.length})</span>
                        </>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, marginLeft: '6px' }}>
                    {!isAllSelected && (
                        <span
                            onClick={(e) => {
                                e.stopPropagation();
                                onChange('all');
                            }}
                            title="Effacer le filtre boutique"
                            style={{
                                color: '#94a3b8',
                                fontSize: '12px',
                                padding: '1px 4px',
                                borderRadius: '4px',
                                cursor: 'pointer',
                            }}
                            onMouseEnter={e => (e.currentTarget.style.color = '#ef4444')}
                            onMouseLeave={e => (e.currentTarget.style.color = '#94a3b8')}
                        >
                            ✕
                        </span>
                    )}
                    <span style={{ fontSize: '10px', color: '#64748b', transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}>
                        ▼
                    </span>
                </div>
            </div>

            {/* Dropdown Menu */}
            {isOpen && (
                <div
                    style={{
                        position: 'absolute',
                        top: 'calc(100% + 4px)',
                        left: 0,
                        right: 0,
                        background: '#ffffff',
                        borderRadius: '12px',
                        border: '1px solid #cbd5e1',
                        boxShadow: '0 12px 28px -4px rgba(0, 0, 0, 0.15), 0 8px 12px -6px rgba(0, 0, 0, 0.08)',
                        zIndex: 99999,
                        padding: '8px',
                        maxHeight: '380px',
                        display: 'flex',
                        flexDirection: 'column',
                    }}
                >
                    {/* Search Field */}
                    <div style={{ marginBottom: '8px', position: 'relative' }}>
                        <input
                            type="text"
                            placeholder="Rechercher une boutique..."
                            value={searchTerm}
                            autoFocus
                            onChange={e => setSearchTerm(e.target.value)}
                            onClick={e => e.stopPropagation()}
                            style={{
                                width: '100%',
                                padding: '8px 10px 8px 30px',
                                borderRadius: '6px',
                                border: '1px solid #cbd5e1',
                                fontSize: '12px',
                                outline: 'none',
                                background: '#f8fafc',
                                boxSizing: 'border-box',
                            }}
                        />
                        <span style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8', pointerEvents: 'none' }}>
                            🔍
                        </span>
                        {searchTerm && (
                            <span
                                onClick={() => setSearchTerm('')}
                                style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', fontSize: '11px', color: '#94a3b8', cursor: 'pointer' }}
                            >
                                ✕
                            </span>
                        )}
                    </div>

                    {/* Quick Options */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', borderBottom: '1px solid #f1f5f9', paddingBottom: '6px', marginBottom: '6px' }}>
                        <div
                            onClick={() => {
                                onChange('all');
                                setIsOpen(false);
                            }}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '7px 10px',
                                borderRadius: '6px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                background: isAllSelected ? '#eff6ff' : 'transparent',
                                color: isAllSelected ? '#1e40af' : '#0f172a',
                                fontWeight: isAllSelected ? 700 : 500,
                            }}
                            onMouseEnter={e => {
                                if (!isAllSelected) e.currentTarget.style.background = '#f8fafc';
                            }}
                            onMouseLeave={e => {
                                if (!isAllSelected) e.currentTarget.style.background = 'transparent';
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span>🏪</span>
                                <span>Toutes les boutiques</span>
                            </div>
                            <span style={{ fontSize: '11px', color: '#64748b' }}>({vendors.length})</span>
                        </div>

                        <div
                            onClick={() => {
                                onChange('ahizan_official');
                                setIsOpen(false);
                            }}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '7px 10px',
                                borderRadius: '6px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                background: isOfficialSelected ? '#eff6ff' : 'transparent',
                                color: isOfficialSelected ? '#1e40af' : '#0f172a',
                                fontWeight: isOfficialSelected ? 700 : 500,
                            }}
                            onMouseEnter={e => {
                                if (!isOfficialSelected) e.currentTarget.style.background = '#f8fafc';
                            }}
                            onMouseLeave={e => {
                                if (!isOfficialSelected) e.currentTarget.style.background = 'transparent';
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span>🏛️</span>
                                <span>Catalogue Officiel Ahizan</span>
                            </div>
                            <span style={{ fontSize: '11px', color: '#64748b' }}>({officialCount})</span>
                        </div>
                    </div>

                    {/* Vendors Header */}
                    <div style={{ fontSize: '10px', fontWeight: 800, textTransform: 'uppercase', color: '#94a3b8', padding: '4px 8px', letterSpacing: '0.5px' }}>
                        Boutiques Marchandes ({filteredVendors.length})
                    </div>

                    {/* Vendors Scroll List */}
                    <div style={{ overflowY: 'auto', flex: 1, maxHeight: '220px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        {filteredVendors.length === 0 ? (
                            <div style={{ padding: '16px', textAlign: 'center', fontSize: '12px', color: '#94a3b8' }}>
                                Aucune boutique trouvée
                            </div>
                        ) : (
                            filteredVendors.map((v: any) => {
                                const isSelected = String(v.id) === String(selectedVendor);
                                const productCount = vendorProductCounts[v.id] || 0;
                                return (
                                    <div
                                        key={v.id}
                                        onClick={() => {
                                            onChange(String(v.id));
                                            setIsOpen(false);
                                        }}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            padding: '8px 10px',
                                            borderRadius: '6px',
                                            fontSize: '12px',
                                            cursor: 'pointer',
                                            background: isSelected ? '#eff6ff' : 'transparent',
                                            color: isSelected ? '#1e40af' : '#1f2937',
                                            fontWeight: isSelected ? 700 : 500,
                                            transition: 'background 0.1s',
                                        }}
                                        onMouseEnter={e => {
                                            if (!isSelected) e.currentTarget.style.background = '#f8fafc';
                                        }}
                                        onMouseLeave={e => {
                                            if (!isSelected) e.currentTarget.style.background = 'transparent';
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                                            {v.logo?.preview ? (
                                                <img
                                                    src={v.logo.preview}
                                                    alt=""
                                                    style={{ width: '22px', height: '22px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                                                />
                                            ) : (
                                                <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: '#e2e8f0', color: '#475569', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: 800, flexShrink: 0 }}>
                                                    {v.name?.charAt(0).toUpperCase() || 'V'}
                                                </div>
                                            )}
                                            <div style={{ overflow: 'hidden' }}>
                                                <div style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', color: '#0f172a', fontWeight: 600 }}>
                                                    {v.name}
                                                </div>
                                                {v.zone && (
                                                    <div style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 400 }}>
                                                        {v.zone}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                            <span style={{ fontSize: '10px', background: productCount > 0 ? '#dcfce7' : '#f1f5f9', color: productCount > 0 ? '#15803d' : '#94a3b8', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                                                {productCount} art.
                                            </span>
                                            <span style={{ fontSize: '10px', background: '#f1f5f9', color: '#64748b', padding: '1px 5px', borderRadius: '4px', fontWeight: 700 }}>
                                                #{v.id}
                                            </span>
                                            {isSelected && <span style={{ color: '#2563eb', fontWeight: 800, fontSize: '13px' }}>✓</span>}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export function ProductListComponent() {
    const queryClient = useQueryClient();

    // Helper formatPrice
    const formatPrice = (val?: number | null) => (val ? `${Math.round(val).toLocaleString('fr-FR')} FCFA` : '0 FCFA');

    // Active View Tab: 'all' | 'official' | 'vendor_proposals' | 'pending' | 'unvalidated_variants' | 'settings'
    const [activeTab, setActiveTab] = useState<'all' | 'official' | 'vendor_proposals' | 'pending' | 'unvalidated_variants' | 'options_governance' | 'settings'>('official');

    // Search, Filters & Sorting
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
        }, 350);
        return () => clearTimeout(timer);
    }, [searchTerm]);
    const [selectedCategory, setSelectedCategory] = useState('all');
    const [selectedVendor, setSelectedVendor] = useState('all');
    const [selectedStatus, setSelectedStatus] = useState('all');
    const [selectedPromotion, setSelectedPromotion] = useState<'all' | 'on_promo' | 'regular'>('all');
    const [sortBy, setSortBy] = useState<'created_desc' | 'created_asc' | 'name_asc' | 'name_desc' | 'price_asc' | 'price_desc' | 'promo_first' | 'variants_desc'>('created_desc');
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(25);
    const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
    const [isAiAssistantOpen, setIsAiAssistantOpen] = useState(false);
    const [aiAssistantProductId, setAiAssistantProductId] = useState<string | null>(null);

    // Modal state for Approval Review
    const [reviewProduct, setReviewProduct] = useState<MarketplaceProduct | null>(null);
    const [reviewStep, setReviewStep] = useState<1 | 2>(1);
    const [createdOfficialProduct, setCreatedOfficialProduct] = useState<any | null>(null);
    const [reviewDecision, setReviewDecision] = useState<'approved_official' | 'approved_vendor' | 'rejected'>('approved_official');
    const [rejectionReasonInput, setRejectionReasonInput] = useState('');
    const [rejectScope, setRejectScope] = useState<'all' | 'specific_offer'>('all');
    const [rejectedOfferIds, setRejectedOfferIds] = useState<string[]>([]);
    const [isSubmittingReview, setIsSubmittingReview] = useState(false);
    const [selectedDeclinationForDetails, setSelectedDeclinationForDetails] = useState<any | null>(null);

    // Option Groups & Values Manager for Variants
    const [editingVariantOptions, setEditingVariantOptions] = useState<{
        variantId: string;
        variantName?: string;
        productName?: string;
        productId?: string;
        options: Array<{ groupName: string; valueName: string }>;
    } | null>(null);
    const [isSavingVariantOptions, setIsSavingVariantOptions] = useState(false);

    // Form state for creating/promoting to Official Product inside Review Modal
    const [officialTitle, setOfficialTitle] = useState('');
    const [officialSlug, setOfficialSlug] = useState('');
    const [officialShortDescription, setOfficialShortDescription] = useState('');
    const [officialDescription, setOfficialDescription] = useState('');
    const [officialSku, setOfficialSku] = useState('');
    const [officialEan, setOfficialEan] = useState('');
    const [officialCollectionIds, setOfficialCollectionIds] = useState<string[]>([]);
    const [officialFacetValueIds, setOfficialFacetValueIds] = useState<string[]>([]);
    const [approveVendorOfferCheckbox, setApproveVendorOfferCheckbox] = useState(true);
    const [reviewAssets, setReviewAssets] = useState<any[]>([]);
    const [reviewFeaturedAssetId, setReviewFeaturedAssetId] = useState<string | null>(null);
    const [selectedOfficialAiImages, setSelectedOfficialAiImages] = useState<any[]>([]);
    const [appliedAiOptionGroups, setAppliedAiOptionGroups] = useState<any[]>([]);
    const [appliedAiVariantsMatrix, setAppliedAiVariantsMatrix] = useState<any[]>([]);
    const [examinerNewGroupName, setExaminerNewGroupName] = useState('');
    const [examinerNewGroupValues, setExaminerNewGroupValues] = useState('');
    const [examinerVariantOptionEdits, setExaminerVariantOptionEdits] = useState<Record<string, Record<string, string>>>({});
    const [cropTargetContext, setCropTargetContext] = useState<'edit' | 'review'>('edit');

    // Modal state for Editing Ahizan Product
    const [editingProduct, setEditingProduct] = useState<MarketplaceProduct | null>(null);
    const [editFormData, setEditFormData] = useState<{
        name: string;
        slug: string;
        description: string;
        shortDescription: string;
        collectionIds: string[];
        enabled: boolean;
    }>({
        name: '',
        slug: '',
        description: '',
        shortDescription: '',
        collectionIds: [],
        enabled: true,
    });
    const [editAssets, setEditAssets] = useState<Array<{ id: string; preview: string }>>([]);
    const [editFeaturedAssetId, setEditFeaturedAssetId] = useState<string | null>(null);
    const [isUploadingAssets, setIsUploadingAssets] = useState(false);
    const [isSavingProduct, setIsSavingProduct] = useState(false);
    const [adminCropState, setAdminCropState] = useState<{
        queue: File[];
        currentIndex: number;
        currentSrc: string;
        currentFile: File;
    } | null>(null);

    // Modal state for Regrafting a Variant to another Product ("Greffer à un autre produit")
    const [regraftModalData, setRegraftModalData] = useState<{
        variant: any;
        offer?: any;
        currentProduct: MarketplaceProduct;
    } | null>(null);
    const [regraftTab, setRegraftTab] = useState<'existing' | 'new_official'>('existing');
    const [regraftSearchTerm, setRegraftSearchTerm] = useState('');
    const [regraftSearchResults, setRegraftSearchResults] = useState<any[]>([]);
    const [isLoadingRegraftSearch, setIsLoadingRegraftSearch] = useState(false);
    const [selectedTargetProduct, setSelectedTargetProduct] = useState<any | null>(null);
    const [selectedTargetVariantId, setSelectedTargetVariantId] = useState<string | null>(null);
    const [isSubmittingRegraft, setIsSubmittingRegraft] = useState(false);

    // Form states for creating a new official product from regraft modal
    const [regraftNewTitle, setRegraftNewTitle] = useState('');
    const [regraftNewSlug, setRegraftNewSlug] = useState('');
    const [regraftNewShortDesc, setRegraftNewShortDesc] = useState('');
    const [regraftNewDesc, setRegraftNewDesc] = useState('');
    const [regraftNewSku, setRegraftNewSku] = useState('');
    const [regraftNewEan, setRegraftNewEan] = useState('');
    const [regraftNewCollectionIds, setRegraftNewCollectionIds] = useState<string[]>([]);
    const [regraftNewFacetValueIds, setRegraftNewFacetValueIds] = useState<string[]>([]);
    const [regraftNewApproveOffer, setRegraftNewApproveOffer] = useState(true);

    // Seller Offers state & handlers
    const [offersMap, setOffersMap] = useState<Record<string, any[]>>({});
    const [loadingOffersProductId, setLoadingOffersProductId] = useState<string | null>(null);
    const [commentingOfferId, setCommentingOfferId] = useState<string | null>(null);
    const [offerCommentInput, setOfferCommentInput] = useState('');
    const [isSavingOfferReview, setIsSavingOfferReview] = useState(false);

    const handleToggleExpandProduct = async (productId: string) => {
        if (expandedProductId === productId) {
            setExpandedProductId(null);
        } else {
            setExpandedProductId(productId);
            if (!offersMap[productId]) {
                setLoadingOffersProductId(productId);
                try {
                    const data = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId });
                    if (data?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [productId]: data.sellerOffersForProduct }));
                    }
                } catch (err) {
                    console.error('Failed to load seller offers:', err);
                } finally {
                    setLoadingOffersProductId(null);
                }
            }
        }
    };

    const handleReviewOffer = async (offerId: string, productId: string, status: string, rejectionReason?: string) => {
        setIsSavingOfferReview(true);
        try {
            await fetchGraphQL(ADMIN_REVIEW_SELLER_OFFER, {
                id: offerId,
                status,
                rejectionReason: rejectionReason || undefined,
            });
            const data = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId });
            if (data?.sellerOffersForProduct) {
                setOffersMap(prev => ({ ...prev, [productId]: data.sellerOffersForProduct }));
            }
            setCommentingOfferId(null);
            setOfferCommentInput('');
            alert(status === 'approved' ? 'Offre approuvée avec succès !' : 'Remarque envoyée au vendeur avec succès !');
        } catch (err: any) {
            alert('Erreur: ' + err.message);
        } finally {
            setIsSavingOfferReview(false);
        }
    };

    // Fetch Products (server-side filtered & paginated)
    const { data: productsData, isLoading: isLoadingProducts, error: productsError } = useQuery({
        queryKey: [
            'marketplaceProducts',
            activeTab,
            debouncedSearchTerm,
            selectedVendor,
            selectedCategory,
            selectedStatus,
            selectedPromotion,
            sortBy,
            itemsPerPage,
            currentPage,
        ],
        queryFn: () =>
            fetchGraphQL(GET_MARKETPLACE_PRODUCTS, {
                filter: {
                    tab: activeTab,
                    search: debouncedSearchTerm.trim() || undefined,
                    vendorId: selectedVendor !== 'all' ? selectedVendor : undefined,
                    collectionId: selectedCategory !== 'all' ? selectedCategory : undefined,
                    status: selectedStatus !== 'all' ? selectedStatus : undefined,
                    promotion: selectedPromotion !== 'all' ? selectedPromotion : undefined,
                    sortBy,
                    take: itemsPerPage,
                    skip: (currentPage - 1) * itemsPerPage,
                },
            }),
        staleTime: 15_000,
    });

    const { data: countsData } = useQuery({
        queryKey: ['marketplaceProductCounts'],
        queryFn: () =>
            fetchGraphQL(`
                query GetMarketplaceProductCounts {
                    adminMarketplaceProductCounts {
                        totalProducts
                        officialCount
                        vendorProposalCount
                        pendingProducts
                        unvalidatedVariantsCount
                        approvedProducts
                    }
                }
            `),
        staleTime: 30_000,
    });

    // Fetch Collections
    const { data: collectionsData } = useQuery({
        queryKey: ['collections'],
        queryFn: () => fetchGraphQL(GET_COLLECTIONS, { options: { take: 200 } }),
    });

    const { data: cmsTreeData, refetch: refetchCmsTree } = useQuery({
        queryKey: ['cmsCollectionsTree'],
        queryFn: () => fetchGraphQL(GET_CMS_COLLECTIONS_TREE),
    });

    const { data: globalOptionGroupsData } = useQuery({
        queryKey: ['globalOptionGroups'],
        queryFn: () => fetchGraphQL(`
            query GetGlobalOptionGroups {
                getGlobalOptionGroups {
                    id
                    code
                    name
                    options { id code name }
                }
            }
        `),
    });

    const reviewCollectionTree = (cmsTreeData?.cmsCollectionsTree && cmsTreeData.cmsCollectionsTree.length > 0)
        ? cmsTreeData.cmsCollectionsTree
        : (collectionsData?.collections?.items || []).map((c: any) => ({ id: c.id, name: c.name, slug: c.slug }));
    const globalOptionGroupsList: Array<{ id: string; code: string; name: string; options: Array<{ id: string; code: string; name: string }> }> = globalOptionGroupsData?.getGlobalOptionGroups || [];

    // Fetch Vendors
    const { data: vendorsData } = useQuery({
        queryKey: ['vendorsList'],
        queryFn: () => fetchGraphQL(GET_VENDORS_LIST),
    });

    // Fetch Global Settings
    const { data: globalSettingsData } = useQuery({
        queryKey: ['globalSettings'],
        queryFn: () => fetchGraphQL(GET_GLOBAL_SETTINGS),
    });

    // Fetch Facets
    const { data: facetsData } = useQuery({
        queryKey: ['facetsList'],
        queryFn: () => fetchGraphQL(GET_FACETS),
    });

    const products: MarketplaceProduct[] = productsData?.adminMarketplaceProducts?.items || [];
    const totalMarketplaceItems: number = productsData?.adminMarketplaceProducts?.totalItems || 0;
    const collections = collectionsData?.collections?.items || [];
    const facets = facetsData?.facets?.items || [];
    const vendors = vendorsData?.vendors?.items || [];
    const minPrice = globalSettingsData?.globalSettings?.customFields?.minimumMarketplacePrice ?? 0;
    const minStock = globalSettingsData?.globalSettings?.customFields?.minimumMarketplaceStock ?? 1;

    // Automatically populate offersMap from productsData.sellerOffers on load
    useEffect(() => {
        if (productsData?.adminMarketplaceProducts?.items) {
            const initialMap: Record<string, any[]> = {};
            for (const p of productsData.adminMarketplaceProducts.items) {
                if (p.sellerOffers && p.sellerOffers.length > 0) {
                    initialMap[p.id] = p.sellerOffers;
                }
            }
            if (Object.keys(initialMap).length > 0) {
                setOffersMap(prev => ({ ...prev, ...initialMap }));
            }
        }
    }, [productsData]);

    // Comprehensive vendor resolution for a product across direct assignment, seller offers, variants, and channels
    const getProductVendorIds = useMemo(() => {
        return (p: MarketplaceProduct): Set<string> => {
            const ids = new Set<string>();
            if (p.customFields?.vendor?.id) {
                ids.add(String(p.customFields.vendor.id));
            }
            const offers = [
                ...(p.sellerOffers || []),
                ...(offersMap[p.id] || []),
            ];
            for (const off of offers) {
                if (off?.vendor?.id) {
                    ids.add(String(off.vendor.id));
                }
            }
            for (const v of p.variants || []) {
                if (v.vendor?.id) {
                    ids.add(String(v.vendor.id));
                }
                if (v.sellerOffers) {
                    for (const so of v.sellerOffers) {
                        if (so?.vendor?.id) ids.add(String(so.vendor.id));
                    }
                }
                if (v.channels && Array.isArray(v.channels)) {
                    for (const ch of v.channels) {
                        const matchedVendor = vendors.find((vdr: any) => 
                            (vdr.channel?.id && String(vdr.channel.id) === String(ch.id)) ||
                            (vdr.channel?.code && vdr.channel.code === ch.code) ||
                            String(vdr.id) === String(ch.code?.replace('vendor-', ''))
                        );
                        if (matchedVendor) ids.add(String(matchedVendor.id));
                    }
                }
            }
            if (p.channels && Array.isArray(p.channels)) {
                for (const ch of p.channels) {
                    const matchedVendor = vendors.find((vdr: any) => 
                        (vdr.channel?.id && String(vdr.channel.id) === String(ch.id)) ||
                        (vdr.channel?.code && vdr.channel.code === ch.code) ||
                        String(vdr.id) === String(ch.code?.replace('vendor-', ''))
                    );
                    if (matchedVendor) ids.add(String(matchedVendor.id));
                }
            }
            return ids;
        };
    }, [offersMap, vendors]);

    // Compute live count of products per vendor
    const vendorProductCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const p of products) {
            const vIds = getProductVendorIds(p);
            for (const id of vIds) {
                counts[id] = (counts[id] || 0) + 1;
            }
        }
        return counts;
    }, [products, getProductVendorIds]);

    // KPI Metrics calculation (global DB counts when available, fallback to current page)
    const metrics = useMemo(() => {
        const serverCounts = countsData?.adminMarketplaceProductCounts;
        if (serverCounts) {
            const totalVariants = products.reduce((acc, p) => acc + (p.variants?.length || 0), 0);
            return {
                totalProducts: serverCounts.totalProducts,
                officialCount: serverCounts.officialCount,
                vendorProposalCount: serverCounts.vendorProposalCount,
                pendingProducts: serverCounts.pendingProducts,
                unvalidatedVariantsCount: serverCounts.unvalidatedVariantsCount,
                approvedProducts: serverCounts.approvedProducts,
                totalVariants,
            };
        }
        const totalProducts = products.length;
        const officialCount = products.filter(p => !p.customFields?.vendor || p.customFields.vendor.name === 'Ahizan' || p.customFields.approvalStatus === 'approved').length;
        const vendorProposalCount = products.filter(p => !!p.customFields?.vendor && p.customFields.vendor.name !== 'Ahizan' && p.customFields?.approvalStatus !== 'approved').length;
        const pendingProducts = products.filter(p => {
            const approvalStatus = p.customFields?.approvalStatus || 'approved';
            const offers = [...(offersMap[p.id] || p.sellerOffers || [])];
            const hasPendingOffers = offers.some((off: any) => off.status === 'pending') ||
                p.variants?.some(v => {
                    const st = (v.customFields as any)?.offerStatus || (v as any).customFieldsOfferstatus;
                    return st === 'PENDING' || st === 'pending';
                });
            return approvalStatus === 'pending' || hasPendingOffers;
        }).length;
        const unvalidatedVariantsCount = products.reduce((acc, p) => {
            const offers = [...(offersMap[p.id] || p.sellerOffers || [])];
            const pendingOffersCount = offers.filter((off: any) => off.status === 'pending').length;
            const pendingVariantsCount = p.variants?.filter(v => {
                const st = (v.customFields as any)?.offerStatus || (v as any).customFieldsOfferstatus;
                return st === 'PENDING' || st === 'pending';
            }).length || 0;
            return acc + Math.max(pendingOffersCount, pendingVariantsCount);
        }, 0);
        const approvedProducts = products.filter(p => (p.customFields?.approvalStatus || 'approved') === 'approved').length;
        const totalVariants = products.reduce((acc, p) => acc + (p.variants?.length || 0), 0);

        return {
            totalProducts,
            officialCount,
            vendorProposalCount,
            pendingProducts,
            unvalidatedVariantsCount,
            approvedProducts,
            totalVariants,
        };
    }, [products, offersMap, countsData]);

    // Tab switcher without destroying the selected vendor filter
    const handleTabChange = (newTab: 'all' | 'official' | 'vendor_proposals' | 'pending' | 'unvalidated_variants' | 'settings') => {
        setActiveTab(newTab);
        setCurrentPage(1);
        if (newTab === 'settings') {
            setSelectedVendor('all');
        }
    };

    // Filtered Products
    const filteredProducts = useMemo(() => {
        return products.filter(p => {
            const approvalStatus = p.customFields?.approvalStatus || 'approved';
            const vendorId = p.customFields?.vendor?.id || '';
            const isVendorProposal = !!p.customFields?.vendor && p.customFields.vendor.name !== 'Ahizan';
            const offers = [...(offersMap[p.id] || p.sellerOffers || [])];
            const hasPendingOffers = offers.some((off: any) => off.status === 'pending') ||
                p.variants?.some(v => {
                    const st = (v.customFields as any)?.offerStatus || (v as any).customFieldsOfferstatus;
                    return st === 'PENDING' || st === 'pending';
                });
            const isPending = approvalStatus === 'pending' || hasPendingOffers;

            // Tab restriction
            if (activeTab === 'all') {
                // Pas de restriction par onglet
            } else if (activeTab === 'pending' && !isPending) {
                return false;
            } else if (activeTab === 'unvalidated_variants' && !hasPendingOffers) {
                return false;
            } else if (activeTab === 'official') {
                // Un produit officiel est une fiche mère Ahizan validée ou générale
                if (isVendorProposal && approvalStatus !== 'approved') {
                    return false;
                }
            } else if (activeTab === 'vendor_proposals') {
                if (!isVendorProposal || approvalStatus === 'approved') {
                    return false;
                }
            }

            // Search query filter (matches name, SKU, ID, vendor name, options)
            if (searchTerm.trim()) {
                const term = searchTerm.toLowerCase();
                const matchName = p.name.toLowerCase().includes(term);
                const matchId = String(p.id) === term.replace('#', '') || (`#${p.id}`).includes(term);
                const matchSku = p.variants?.some(v => v.sku?.toLowerCase().includes(term));
                const matchVendor = 
                    p.customFields?.vendor?.name?.toLowerCase().includes(term) ||
                    offers.some((off: any) => off.vendor?.name?.toLowerCase().includes(term)) ||
                    p.variants?.some(v => v.vendor?.name?.toLowerCase().includes(term));
                const matchOption = p.variants?.some(v => 
                    v.options?.some(o => o.name?.toLowerCase().includes(term))
                );
                if (!matchName && !matchId && !matchSku && !matchVendor && !matchOption) return false;
            }

            // Category filter
            if (selectedCategory !== 'all') {
                const hasCategory = p.collections?.some(c => String(c.id) === String(selectedCategory) || c.name === selectedCategory);
                if (!hasCategory) return false;
            }

            // Vendor filter
            if (selectedVendor !== 'all') {
                if (selectedVendor === 'ahizan_official') {
                    if (vendorId && p.customFields?.vendor?.name !== 'Ahizan') return false;
                } else {
                    const vendorIds = getProductVendorIds(p);
                    if (!vendorIds.has(String(selectedVendor))) {
                        return false;
                    }
                }
            }

            // Promotion filter
            if (selectedPromotion !== 'all') {
                const isPromo = 
                    p.variants?.some(v => v.customFields?.onPromotion || (v.customFields?.promotionalPrice && v.customFields.promotionalPrice > 0)) ||
                    offers.some((off: any) => off.onPromotion || (off.promotionalPrice && off.promotionalPrice > 0));
                
                if (selectedPromotion === 'on_promo' && !isPromo) return false;
                if (selectedPromotion === 'regular' && isPromo) return false;
            }

            // Status filter
            if (selectedStatus !== 'all') {
                if (selectedStatus === 'approved') {
                    const isApproved = approvalStatus === 'approved' || offers.some((o: any) => o.status === 'approved');
                    if (!isApproved) return false;
                } else if (selectedStatus === 'pending') {
                    if (!isPending) return false;
                } else if (selectedStatus === 'rejected') {
                    const isRejectedState = approvalStatus === 'rejected' || offers.some((o: any) => o.status === 'rejected');
                    if (!isRejectedState) return false;
                }
            }

            return true;
        });
    }, [products, activeTab, searchTerm, selectedCategory, selectedVendor, selectedStatus, selectedPromotion, offersMap, getProductVendorIds]);

    // Sorted Products
    const sortedProducts = useMemo(() => {
        const list = [...filteredProducts];
        list.sort((a, b) => {
            if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
            if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
            if (sortBy === 'price_asc') return (a.variants?.[0]?.price || 0) - (b.variants?.[0]?.price || 0);
            if (sortBy === 'price_desc') return (b.variants?.[0]?.price || 0) - (a.variants?.[0]?.price || 0);
            if (sortBy === 'variants_desc') return (b.variants?.length || 0) - (a.variants?.length || 0);
            if (sortBy === 'created_asc') return Number(a.id) - Number(b.id);
            if (sortBy === 'promo_first') {
                const promoA = (a.variants?.some(v => v.customFields?.onPromotion || (v.customFields?.promotionalPrice && v.customFields.promotionalPrice > 0)) ||
                    (offersMap[a.id] || a.sellerOffers || []).some((off: any) => off.onPromotion || (off.promotionalPrice && off.promotionalPrice > 0))) ? 1 : 0;
                const promoB = (b.variants?.some(v => v.customFields?.onPromotion || (v.customFields?.promotionalPrice && v.customFields.promotionalPrice > 0)) ||
                    (offersMap[b.id] || b.sellerOffers || []).some((off: any) => off.onPromotion || (off.promotionalPrice && off.promotionalPrice > 0))) ? 1 : 0;
                return promoB - promoA;
            }
            
            // Default sort: prioritize recently updated/resubmitted products!
            const timeA = new Date((a as any).updatedAt || (a as any).createdAt || 0).getTime();
            const timeB = new Date((b as any).updatedAt || (b as any).createdAt || 0).getTime();
            if (timeB !== timeA) return timeB - timeA;
            return Number(b.id) - Number(a.id);
        });
        return list;
    }, [filteredProducts, sortBy, offersMap]);

    // Paginated Products (already filtered, sorted, and paginated on the server)
    const totalPages = Math.max(1, Math.ceil(totalMarketplaceItems / itemsPerPage));
    const paginatedProducts = products;

    // Approval / Moderation Mutation
    const approvalMutation = useMutation({
        mutationFn: (variables: {
            id: string;
            approvalStatus: string;
            rejectionReason?: string;
            convertToOfficialCatalog?: boolean;
            name?: string;
            slug?: string;
            shortDescription?: string;
            description?: string;
            officialSku?: string;
            ean?: string;
            collectionIds?: string[];
            facetValueIds?: string[];
            approveVendorOffer?: boolean;
        }) =>
            fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                id: variables.id,
                status: variables.approvalStatus,
                rejectionReason: variables.rejectionReason || null,
                convertToOfficialCatalog: !!variables.convertToOfficialCatalog,
                name: variables.name || null,
                slug: variables.slug || null,
                shortDescription: variables.shortDescription || null,
                description: variables.description || null,
                officialSku: variables.officialSku || null,
                ean: variables.ean || null,
                collectionIds: variables.collectionIds || null,
                facetValueIds: variables.facetValueIds || null,
                approveVendorOffer: variables.approveVendorOffer !== undefined ? variables.approveVendorOffer : true,
            }),
        onSuccess: async (data: any, variables: any) => {
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            if (variables?.id) {
                try {
                    const freshOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: variables.id });
                    if (freshOffers?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [variables.id]: freshOffers.sellerOffersForProduct }));
                    }
                } catch (_) {}
            }
            setReviewProduct(null);
            setIsSubmittingReview(false);
        },
        onError: (err: any) => {
            alert('Erreur lors de la modération: ' + err.message);
            setIsSubmittingReview(false);
        },
    });

    // Delete Product Mutation
    const deleteMutation = useMutation({
        mutationFn: async (id: string) => {
            const res = await fetchGraphQL(ADMIN_DELETE_PRODUCT, { id });
            if (res?.adminDeleteProduct?.result === 'NOT_DELETED') {
                throw new Error(res.adminDeleteProduct.message || 'Impossible de supprimer ce produit');
            }
            return res;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
        },
        onError: (err: any) => {
            alert('Erreur lors de la suppression: ' + err.message);
        },
    });

    const handleDeleteSellerOffer = async (offerId: string, productId: string, vendorName?: string) => {
        if (!confirm(`Êtes-vous sûr de vouloir supprimer définitivement cette offre vendeur (${vendorName || 'Vendeur'}) ? Cette action retirera l'offre du Storefront.`)) {
            return;
        }
        try {
            const res = await fetchGraphQL(ADMIN_DELETE_SELLER_OFFER, { offerId });
            if (res?.adminDeleteSellerOffer) {
                alert("L'offre vendeur a été supprimée avec succès.");
                await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                if (productId) {
                    const updatedOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId }).catch(() => null);
                    if (updatedOffers?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [productId]: updatedOffers.sellerOffersForProduct }));
                    }
                }
            } else {
                alert("Impossible de supprimer cette offre.");
            }
        } catch (err: any) {
            alert("Erreur lors de la suppression de l'offre : " + err.message);
        }
    };

    const handleDeleteProductVariant = async (variantId: string, productId: string, variantName?: string) => {
        // Find product to check sibling count
        const product = products.find((p: any) => String(p.id) === String(productId));
        if (product && product.variants && product.variants.length <= 1) {
            alert("⚠️ Action bloquée : Impossible de supprimer la dernière déclinaison d'un produit. Tout produit du catalogue doit obligatoirement conserver au moins une déclinaison.");
            return;
        }

        // Check if there are seller offers attached to this variant
        const productOffers = offersMap[productId] || product?.sellerOffers || [];
        const attachedOffers = productOffers.filter((off: any) => String(off.productVariant?.id) === String(variantId) || String(off.customFields?.productVariantId) === String(variantId));
        if (attachedOffers.length > 0) {
            alert(`⚠️ Action bloquée : Cette déclinaison est liée à ${attachedOffers.length} offre(s) vendeur.\n\nVous ne pouvez pas supprimer une déclinaison ayant des offres actives. Veuillez d'abord supprimer ou transférer ces offres vendeurs.`);
            return;
        }

        if (!confirm(`Êtes-vous sûr de vouloir supprimer définitivement la déclinaison "${variantName || variantId}" ?`)) {
            return;
        }
        try {
            const res = await fetchGraphQL(ADMIN_DELETE_PRODUCT_VARIANT, { variantId });
            if (res?.adminDeleteProductVariant?.result === 'DELETED') {
                alert("La déclinaison a été supprimée avec succès.");
                await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            } else if (res?.adminDeleteProductVariant?.result === 'HAS_OFFERS') {
                alert(res?.adminDeleteProductVariant?.message || "⚠️ Impossible de supprimer : des offres vendeurs sont actives sur cette déclinaison.");
            } else if (res?.adminDeleteProductVariant?.result === 'LAST_VARIANT') {
                alert(res?.adminDeleteProductVariant?.message || "⚠️ Impossible de supprimer la dernière déclinaison du produit.");
            } else {
                alert(res?.adminDeleteProductVariant?.message || "Impossible de supprimer cette déclinaison.");
            }
        } catch (err: any) {
            alert("Erreur lors de la suppression de la déclinaison : " + err.message);
        }
    };

    // Quick Action Handlers
    const handleQuickApprove = (product: MarketplaceProduct) => {
        if (confirm(`Adopter et publier "${product.name}" au catalogue officiel Ahizan (la fiche produit et les offres associées seront validées) ?`)) {
            approvalMutation.mutate({
                id: product.id,
                approvalStatus: 'approved',
                convertToOfficialCatalog: true,
                approveVendorOffer: true,
                rejectionReason: '',
            });
        }
    };

    const handleOpenReview = async (product: MarketplaceProduct) => {
        const isAlreadyOfficial = !product.customFields?.vendor || product.customFields?.vendor?.name === 'Ahizan' || (product.customFields as any)?.isOfficialCatalog === true;

        setReviewProduct(product);
        setReviewStep(1);
        setCreatedOfficialProduct(isAlreadyOfficial ? product : null);
        setReviewDecision(isAlreadyOfficial ? 'approved_vendor' : (product.customFields?.approvalStatus === 'rejected' ? 'rejected' : 'approved_official'));
        setRejectionReasonInput(product.customFields?.rejectionReason || '');
        setRejectScope('all');
        setRejectedOfferIds([]);
        setRegraftSearchTerm('');
        setSelectedTargetProduct(isAlreadyOfficial ? product : null);
        setIsLoadingRegraftSearch(true);

        // Pre-fill Official Product form fields from vendor submission
        setOfficialTitle(product.name || '');
        setOfficialSlug(product.slug || (product.name ? product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : ''));
        setOfficialShortDescription(product.customFields?.shortDescription || '');
        setOfficialDescription(product.description || '');
        setOfficialSku(product.variants?.[0]?.sku || `AHZ-${product.id}`);
        setOfficialEan((product.variants?.[0]?.customFields as any)?.ean || '');
        const initialColIds = (product.collections || [])
            .filter((c: any) => String(c.id) !== '1' && c.name !== '__root_collection__')
            .map((c: any) => String(c.id));
        setOfficialCollectionIds(
            reviewCollectionTree.length > 0 ? expandIdsWithAncestors(reviewCollectionTree, initialColIds) : initialColIds
        );
        setOfficialFacetValueIds((product.facetValues || []).map((f: any) => f.id));
        setAppliedAiOptionGroups(
            Array.isArray((product as any).optionGroups)
                ? (product as any).optionGroups.map((og: any) => ({
                    name: og.name,
                    values: (og.options || []).map((o: any) => o.name).filter(Boolean),
                }))
                : []
        );
        setExaminerNewGroupName('');
        setExaminerNewGroupValues('');
        const initialVarEdits: Record<string, Record<string, string>> = {};
        for (const v of product.variants || []) {
            const map: Record<string, string> = {};
            for (const opt of (v as any).options || []) {
                const gName = opt.group?.name;
                if (gName && opt.name) map[gName] = opt.name;
            }
            initialVarEdits[String(v.id)] = map;
        }
        setExaminerVariantOptionEdits(initialVarEdits);
        setApproveVendorOfferCheckbox(true);

        const initialAssets = product.assets || (product.featuredAsset ? [product.featuredAsset] : []);
        setReviewAssets(initialAssets);
        setReviewFeaturedAssetId(product.featuredAsset?.id || initialAssets[0]?.id || null);
        setSelectedOfficialAiImages([]);

        try {
            // Fetch live seller offers and official products concurrently
            const [offersData, officialProdsData] = await Promise.all([
                fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: product.id }).catch(() => null),
                fetchGraphQL(SEARCH_OFFICIAL_PRODUCTS, { term: '', take: 20 }).catch(() => null)
            ]);

            if (offersData?.sellerOffersForProduct) {
                setOffersMap(prev => ({ ...prev, [product.id]: offersData.sellerOffersForProduct }));
            }

            const rawItems = (officialProdsData?.searchOfficialProducts?.items || []);
            // Include current product at top if already official
            const items = isAlreadyOfficial 
                ? [product, ...rawItems.filter((p: any) => String(p.id) !== String(product.id))]
                : rawItems.filter((p: any) => String(p.id) !== String(product.id));
            setRegraftSearchResults(items);
        } catch (err) {
            console.error('Error prefetching offers or official products:', err);
        } finally {
            setIsLoadingRegraftSearch(false);
        }
    };

    const handleApplyAiSuggestions = async (data: {
        title: string;
        shortDescription: string;
        description: string;
        seoTitle: string;
        seoDescription: string;
        collectionId?: string;
        collectionIds?: string[];
        facetValueIds?: string[];
        selectedImages: any[];
        specs: any[];
        optionGroups?: any[];
        selectedVariants?: any[];
        variantOptionUpdates?: Array<{ variantId: string; options: Array<{ groupName: string; valueName: string }> }>;
        isSpamRejection?: boolean;
        rejectionReason?: string;
        targetProductIdToRegraft?: string;
        targetVariantIdToMerge?: string;
    }) => {
        const currentProdId = aiAssistantProductId || reviewProduct?.id;
        if (!currentProdId) {
            alert("Erreur: Identifiant du produit introuvable.");
            return;
        }

        setIsSubmittingReview(true);
        try {
            // Case 1: Spam / non-compliant rejection
            if (data.isSpamRejection) {
                const reason = data.rejectionReason || 'Soumission non conforme aux critères du catalogue officiel Ahizan.';
                await fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                    id: currentProdId,
                    status: 'rejected',
                    rejectionReason: reason,
                    convertToOfficialCatalog: false,
                });

                await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                setIsAiAssistantOpen(false);
                setAiAssistantProductId(null);
                setReviewProduct(null);
                setCreatedOfficialProduct(null);
                alert(`🚫 Produit #${currentProdId} rejeté. Le motif a été notifié au vendeur.`);
                return;
            }

            // Case 2: Direct Re-greffing to an existing official catalog product
            if (data.targetProductIdToRegraft) {
                const targetProd = regraftSearchResults.find((p: any) => String(p.id) === String(data.targetProductIdToRegraft)) || { id: data.targetProductIdToRegraft };
                const currentProd = reviewProduct || (productsData?.adminMarketplaceProducts?.items || []).find((p: any) => String(p.id) === String(currentProdId));
                const variantIds = (currentProd?.variants || []).map((v: any) => String(v.id)).filter(Boolean);

                if (variantIds.length > 0) {
                    for (const varId of variantIds) {
                        if (data.targetVariantIdToMerge) {
                            await fetchGraphQL(MERGE_VARIANT_INTO_TARGET_VARIANT, {
                                sourceVariantId: varId,
                                targetVariantId: String(data.targetVariantIdToMerge),
                            });
                        } else {
                            await fetchGraphQL(REASSIGN_VARIANT_TO_PRODUCT, {
                                variantId: varId,
                                targetProductId: String(targetProd.id),
                                approveOffer: true,
                            });
                        }
                    }
                    if (!data.targetVariantIdToMerge) {
                        if (data.variantOptionUpdates && data.variantOptionUpdates.length > 0) {
                            for (const upd of data.variantOptionUpdates) {
                                if (upd.options.length > 0) {
                                    await fetchGraphQL(ADMIN_CONFIGURE_VARIANT_OPTIONS, {
                                        variantId: upd.variantId,
                                        options: upd.options,
                                    }).catch(() => null);
                                }
                            }
                        }
                        await fetchGraphQL(ADMIN_SYNC_PRODUCT_VARIANT_NAMES, { productId: String(targetProd.id) }).catch(() => null);
                    }
                } else {
                    await fetchGraphQL(REASSIGN_VARIANT_TO_PRODUCT, {
                        variantId: currentProdId,
                        targetProductId: String(targetProd.id),
                        approveOffer: true,
                    }).catch(() => null);
                }

                await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                setIsAiAssistantOpen(false);
                setAiAssistantProductId(null);
                setReviewProduct(null);
                setCreatedOfficialProduct(null);
                alert(`🔗 L'offre du vendeur a été raccordée avec succès à la fiche officielle #${targetProd.id} !`);
                return;
            }

            // Case 3: Official Catalog Validation & Direct Save (Persist Master + Option Groups + Variants Matrix at once)
            const cleanTitle = (data.title || '').trim();
            if (!cleanTitle) {
                alert("Erreur: Le nom du produit officiel ne peut pas être vide.");
                return;
            }

            const safeTitle = cleanTitle.slice(0, 250);
            const rawSlug = cleanTitle
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/(^-|-$)/g, '');
            const safeSlug = rawSlug.slice(0, 250);
            const safeShortDesc = data.shortDescription?.trim() ? data.shortDescription.trim().slice(0, 250) : undefined;
            const targetCollectionIds = (data.collectionIds && data.collectionIds.length > 0) 
                ? data.collectionIds 
                : (data.collectionId ? [data.collectionId] : undefined);
            
            const formattedImages = (data.selectedImages || []).map((img: any) => {
                if (typeof img === 'string') {
                    return { url: img, isPrimary: false };
                }
                return {
                    url: img.url || img.preview || img.source || '',
                    isPrimary: !!img.isPrimary,
                    label: img.label || undefined,
                };
            }).filter((img: any) => !!img.url);

            await fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                id: currentProdId,
                status: 'approved',
                convertToOfficialCatalog: true,
                name: safeTitle,
                slug: safeSlug || undefined,
                shortDescription: safeShortDesc,
                description: data.description?.trim() || undefined,
                collectionIds: targetCollectionIds,
                facetValueIds: data.facetValueIds && data.facetValueIds.length > 0 ? data.facetValueIds : undefined,
                optionGroups: data.optionGroups && data.optionGroups.length > 0
                    ? data.optionGroups.map((g: any) => ({ name: g.name, values: g.values }))
                    : undefined,
                approveVendorOffer: true, // Auto-approve seller offers when validating the product sheet
                selectedImages: formattedImages.length > 0 ? formattedImages : undefined,
            });

            if (data.variantOptionUpdates && data.variantOptionUpdates.length > 0) {
                for (const upd of data.variantOptionUpdates) {
                    if (upd.options.length > 0) {
                        await fetchGraphQL(ADMIN_CONFIGURE_VARIANT_OPTIONS, {
                            variantId: upd.variantId,
                            options: upd.options,
                        }).catch(() => null);
                    }
                }
                await fetchGraphQL(ADMIN_SYNC_PRODUCT_VARIANT_NAMES, { productId: currentProdId }).catch(() => null);
            }

            // Close all modals immediately (No blocking delay)
            setIsAiAssistantOpen(false);
            setAiAssistantProductId(null);
            setReviewProduct(null);
            setCreatedOfficialProduct(null);
            setReviewStep(1);
            setIsSubmittingReview(false);

            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });

            alert(`💾 Succès ! La fiche officielle "${cleanTitle}" a été normalisée et enregistrée avec succès au catalogue.`);
        } catch (err: any) {
            console.error('[handleApplyAiSuggestions] Error saving to database:', err);
            alert(`❌ Erreur lors de l'enregistrement en base de données : ${err.message || err}`);
            throw err;
        } finally {
            setIsSubmittingReview(false);
        }
    };

    const handleProceedToStep2WithoutMutating = (targetProd?: any) => {
        setCreatedOfficialProduct(targetProd || selectedTargetProduct || reviewProduct);
        setReviewStep(2);
    };

    const handleReviewAndReassign = async (targetProduct: any) => {
        if (!reviewProduct || !targetProduct) return;

        setIsSubmittingReview(true);
        try {
            let variantIds: string[] = [];

            if (reviewProduct.variants && reviewProduct.variants.length > 0) {
                variantIds = reviewProduct.variants.map((v: any) => String(v.id)).filter(Boolean);
            }

            if (variantIds.length === 0 && offersMap[reviewProduct.id] && offersMap[reviewProduct.id].length > 0) {
                variantIds = offersMap[reviewProduct.id]
                    .map((off: any) => off.productVariant?.id)
                    .filter(Boolean)
                    .map(String);
            }

            if (variantIds.length === 0) {
                const freshProd = await fetchGraphQL(`
                    query GetProductVariantsDirect($id: ID!) {
                        product(id: $id) {
                            id
                            variants {
                                id
                            }
                        }
                    }
                `, { id: reviewProduct.id });
                if (freshProd?.product?.variants && freshProd.product.variants.length > 0) {
                    variantIds = freshProd.product.variants.map((v: any) => String(v.id)).filter(Boolean);
                }
            }

            if (variantIds.length === 0) {
                alert('Aucune déclinaison trouvée sur cette proposition.');
                setIsSubmittingReview(false);
                return;
            }

            await Promise.all(
                variantIds.map(varId => {
                    if (selectedTargetVariantId) {
                        return fetchGraphQL(MERGE_VARIANT_INTO_TARGET_VARIANT, {
                            sourceVariantId: varId,
                            targetVariantId: selectedTargetVariantId,
                        });
                    } else {
                        return fetchGraphQL(REASSIGN_VARIANT_TO_PRODUCT, {
                            variantId: varId,
                            targetProductId: targetProduct.id,
                            approveOffer: false, // We will moderate in Step 2!
                        });
                    }
                })
            );

            setCreatedOfficialProduct(targetProduct);

            // Fetch offers for the target product
            const updatedOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: targetProduct.id });
            if (updatedOffers?.sellerOffersForProduct) {
                setOffersMap(prev => ({ ...prev, [targetProduct.id]: updatedOffers.sellerOffersForProduct }));
            }

            setSelectedTargetVariantId(null);
            setReviewStep(2);
            setIsSubmittingReview(false);
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
        } catch (err: any) {
            console.error('Error reassigning variant:', err);
            alert('Erreur lors du raccordement : ' + err.message);
        } finally {
            setIsSubmittingReview(false);
        }
    };

    const handleSubmitStep1 = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!reviewProduct) return;

        if (reviewDecision === 'rejected') {
            if (!rejectionReasonInput.trim()) {
                alert('Veuillez indiquer un motif de refus pour informer le vendeur.');
                return;
            }
            setIsSubmittingReview(true);
            try {
                approvalMutation.mutate({
                    id: reviewProduct.id,
                    approvalStatus: 'rejected',
                    convertToOfficialCatalog: false,
                    rejectionReason: rejectionReasonInput,
                });
            } finally {
                setIsSubmittingReview(false);
            }
            return;
        }

        if (reviewDecision === 'approved_official') {
            if (!officialTitle.trim()) {
                alert('Veuillez indiquer un titre officiel propre pour la fiche catalogue.');
                return;
            }
            setIsSubmittingReview(true);
            try {
                const formattedReviewImages = (reviewAssets || []).map((img: any, idx: number) => {
                    const url = typeof img === 'string' ? img : (img.preview || img.source || (img.id ? String(img.id) : ''));
                    const isPrimary = (reviewFeaturedAssetId && String(img.id) === String(reviewFeaturedAssetId)) || idx === 0;
                    return {
                        url,
                        isPrimary,
                        label: img.label || (idx === 0 ? 'Photo Principale' : `Photo secondaire #${idx + 1}`),
                    };
                }).filter((img: any) => !!img.url);

                const res = await fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                    id: reviewProduct.id,
                    status: 'approved',
                    convertToOfficialCatalog: true,
                    name: officialTitle.trim(),
                    slug: officialSlug.trim() || undefined,
                    shortDescription: officialShortDescription.trim() || undefined,
                    description: officialDescription.trim() || undefined,
                    officialSku: officialSku.trim() || undefined,
                    ean: officialEan.trim() || undefined,
                    collectionIds: officialCollectionIds.length > 0 ? officialCollectionIds : undefined,
                    facetValueIds: officialFacetValueIds.length > 0 ? officialFacetValueIds : undefined,
                    approveVendorOffer: true, // Auto-approve vendor's offers when product is validated!
                    optionGroups: appliedAiOptionGroups.length > 0 ? appliedAiOptionGroups : undefined,
                    variantsMatrix: appliedAiVariantsMatrix.length > 0 ? appliedAiVariantsMatrix : undefined,
                    selectedImages: formattedReviewImages.length > 0 ? formattedReviewImages : undefined,
                });

                const createdProd = res?.adminReviewProduct;
                setCreatedOfficialProduct(createdProd || reviewProduct);

                const editedEntries = Object.entries(examinerVariantOptionEdits)
                    .map(([variantId, optMap]) => ({
                        variantId,
                        options: Object.entries(optMap)
                            .filter(([g, v]) => g.trim() && v.trim())
                            .map(([groupName, valueName]) => ({ groupName: groupName.trim(), valueName: valueName.trim() })),
                    }))
                    .filter(item => item.options.length > 0);
                if (editedEntries.length > 0) {
                    for (const upd of editedEntries) {
                        await fetchGraphQL(ADMIN_CONFIGURE_VARIANT_OPTIONS, {
                            variantId: upd.variantId,
                            options: upd.options,
                        }).catch(() => null);
                    }
                    await fetchGraphQL(ADMIN_SYNC_PRODUCT_VARIANT_NAMES, {
                        productId: createdProd?.id || reviewProduct.id,
                    }).catch(() => null);
                }

                if (createdProd?.id) {
                    const updatedOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: createdProd.id });
                    if (updatedOffers?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [createdProd.id]: updatedOffers.sellerOffersForProduct }));
                    }
                }

                setReviewStep(2);
                setIsSubmittingReview(false);
                queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            } catch (err: any) {
                alert('Erreur lors de la création de la fiche officielle : ' + err.message);
            } finally {
                setIsSubmittingReview(false);
            }
        }
    };

    const handleApproveAllOffers = async (offersList: any[]) => {
        setIsSubmittingReview(true);
        try {
            await Promise.all(
                offersList.map(off =>
                    fetchGraphQL(ADMIN_REVIEW_SELLER_OFFER, {
                        id: off.id || off.productVariant?.id,
                        status: 'approved',
                    })
                )
            );
            const prodId = createdOfficialProduct?.id || reviewProduct?.id;
            if (prodId) {
                const updatedOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: prodId });
                if (updatedOffers?.sellerOffersForProduct) {
                    setOffersMap(prev => ({ ...prev, [prodId]: updatedOffers.sellerOffersForProduct }));
                }
            }
            setIsSubmittingReview(false);
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
        } catch (err: any) {
            alert('Erreur lors de la validation groupée : ' + err.message);
        } finally {
            setIsSubmittingReview(false);
        }
    };

    const handleRejectAllOffers = async (offersList: any[], reason: string) => {
        if (!reason.trim()) {
            alert('Veuillez indiquer un motif de refus.');
            return;
        }
        setIsSubmittingReview(true);
        try {
            await Promise.all(
                offersList.map(off =>
                    fetchGraphQL(ADMIN_REVIEW_SELLER_OFFER, {
                        id: off.id || off.productVariant?.id,
                        status: 'rejected',
                        rejectionReason: reason,
                    })
                )
            );
            const prodId = createdOfficialProduct?.id || reviewProduct?.id;
            if (prodId) {
                const updatedOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: prodId });
                if (updatedOffers?.sellerOffersForProduct) {
                    setOffersMap(prev => ({ ...prev, [prodId]: updatedOffers.sellerOffersForProduct }));
                }
            }
            setIsSubmittingReview(false);
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
        } catch (err: any) {
            alert('Erreur lors du rejet groupé : ' + err.message);
        } finally {
            setIsSubmittingReview(false);
        }
    };

    const handleDeleteProduct = (product: MarketplaceProduct) => {
        if (confirm(`Êtes-vous sûr de vouloir supprimer définitivement "${product.name}" ? Cette action est irréversible.`)) {
            deleteMutation.mutate(product.id);
        }
    };

    const handleOpenEditProduct = (product: MarketplaceProduct) => {
        setEditingProduct(product);
        setEditFormData({
            name: product.name || '',
            slug: product.slug || '',
            description: product.description || '',
            shortDescription: product.customFields?.shortDescription || '',
            collectionIds: (product.collections || []).map(c => c.id),
            enabled: product.enabled !== false,
        });

        // Initialize assets list
        const initialAssets: Array<{ id: string; preview: string }> = [];
        const seenIds: { [key: string]: boolean } = {};

        if (product.featuredAsset?.id && product.featuredAsset.preview) {
            initialAssets.push({ id: product.featuredAsset.id, preview: product.featuredAsset.preview });
            seenIds[product.featuredAsset.id] = true;
        }

        if (product.assets && product.assets.length > 0) {
            for (const a of product.assets) {
                if (a?.id && a.preview && !seenIds[a.id]) {
                    initialAssets.push({ id: a.id, preview: a.preview });
                    seenIds[a.id] = true;
                }
            }
        }

        setEditAssets(initialAssets);
        setEditFeaturedAssetId(product.featuredAsset?.id || (initialAssets[0]?.id ?? null));
    };

    const processAdminCropQueue = (files: File[]) => {
        if (!files || files.length === 0) return;
        const firstFile = files[0];
        const reader = new FileReader();
        reader.onload = () => {
            setAdminCropState({
                queue: files,
                currentIndex: 0,
                currentSrc: reader.result as string,
                currentFile: firstFile,
            });
        };
        reader.readAsDataURL(firstFile);
    };

    const handleAssetUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files: File[] = Array.prototype.slice.call(e.target.files || []);
        if (files.length === 0) return;
        setCropTargetContext('edit');
        processAdminCropQueue(files);
        e.target.value = '';
    };

    const handleReviewAssetUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files: File[] = Array.prototype.slice.call(e.target.files || []);
        if (files.length === 0) return;
        setCropTargetContext('review');
        processAdminCropQueue(files);
        e.target.value = '';
    };

    const handleAdminCropComplete = async (finalFile: File) => {
        if (!adminCropState) return;
        setIsUploadingAssets(true);
        try {
            const asset = await uploadAssetFile(finalFile);
            if (asset?.id) {
                if (cropTargetContext === 'review') {
                    setReviewAssets(prev => {
                        const next = [...prev, asset];
                        if (!reviewFeaturedAssetId && next.length > 0) {
                            setReviewFeaturedAssetId(next[0].id);
                        }
                        return next;
                    });
                } else {
                    setEditAssets(prev => {
                        const next = [...prev, asset];
                        if (!editFeaturedAssetId && next.length > 0) {
                            setEditFeaturedAssetId(next[0].id);
                        }
                        return next;
                    });
                }
            }
        } catch (err: any) {
            console.error('Asset upload error:', err);
            alert('Erreur lors du téléversement : ' + err.message);
        } finally {
            setIsUploadingAssets(false);
        }

        const nextIndex = adminCropState.currentIndex + 1;
        if (nextIndex < adminCropState.queue.length) {
            const nextFile = adminCropState.queue[nextIndex];
            const reader = new FileReader();
            reader.onload = () => {
                setAdminCropState({
                    queue: adminCropState.queue,
                    currentIndex: nextIndex,
                    currentSrc: reader.result as string,
                    currentFile: nextFile,
                });
            };
            reader.readAsDataURL(nextFile);
        } else {
            setAdminCropState(null);
        }
    };

    const handleSetFeaturedAsset = (assetId: string) => {
        setEditFeaturedAssetId(assetId);
    };

    const handleRemoveAsset = (assetId: string) => {
        setEditAssets(prev => {
            const filtered = prev.filter(a => a.id !== assetId);
            if (editFeaturedAssetId === assetId) {
                setEditFeaturedAssetId(filtered.length > 0 ? filtered[0].id : null);
            }
            return filtered;
        });
    };

    const handleSetReviewFeaturedAsset = (assetId: string) => {
        setReviewFeaturedAssetId(assetId);
    };

    const handleRemoveReviewAsset = (assetId: string) => {
        setReviewAssets(prev => {
            const filtered = prev.filter(a => a.id !== assetId);
            if (reviewFeaturedAssetId === assetId) {
                setReviewFeaturedAssetId(filtered.length > 0 ? filtered[0].id : null);
            }
            return filtered;
        });
    };

    const handleSaveProductEdit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingProduct) return;
        setIsSavingProduct(true);
        try {
            await fetchGraphQL(ADMIN_UPDATE_PRODUCT, {
                id: editingProduct.id,
                input: {
                    name: editFormData.name,
                    slug: editFormData.slug,
                    description: editFormData.description,
                    shortDescription: editFormData.shortDescription,
                    collectionIds: editFormData.collectionIds,
                    enabled: editFormData.enabled,
                    featuredAssetId: editFeaturedAssetId,
                    assetIds: editAssets.map(a => a.id),
                }
            });
            await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            setEditingProduct(null);
            alert('Fiche produit Ahizan mise à jour avec succès !');
        } catch (err: any) {
            console.error('Error updating Ahizan product:', err);
            alert('Erreur lors de la modification : ' + err.message);
        } finally {
            setIsSavingProduct(false);
        }
    };

    // Handlers for "Greffer à un autre produit"
    const handleOpenRegraftModal = async (variant: any, currentProduct: MarketplaceProduct, offer?: any) => {
        setRegraftModalData({ variant, currentProduct, offer });
        setRegraftTab('existing');
        setSelectedTargetProduct(null);
        setRegraftSearchTerm('');
        setIsLoadingRegraftSearch(true);

        // Pre-fill creation fields for the new official product tab
        const defaultName = variant?.name || currentProduct.name || '';
        setRegraftNewTitle(defaultName);
        setRegraftNewSlug(defaultName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
        setRegraftNewShortDesc(currentProduct.customFields?.shortDescription || '');
        setRegraftNewDesc(currentProduct.description || '');
        setRegraftNewSku(variant?.sku || offer?.sku || `AHZ-${variant?.id || currentProduct.id}`);
        setRegraftNewEan((variant?.customFields as any)?.ean || '');
        setRegraftNewCollectionIds((currentProduct.collections || []).map((c: any) => c.id));
        setRegraftNewFacetValueIds(((currentProduct as any).facetValues || []).map((f: any) => f.id));
        setRegraftNewApproveOffer(true);

        try {
            const data = await fetchGraphQL(SEARCH_OFFICIAL_PRODUCTS, { term: '', take: 20 });
            const items = (data?.searchOfficialProducts?.items || []).filter((p: any) => String(p.id) !== String(currentProduct.id));
            setRegraftSearchResults(items);
        } catch (err) {
            console.error('Error searching products for regraft:', err);
        } finally {
            setIsLoadingRegraftSearch(false);
        }
    };

    const handleSearchTargetProducts = async (term: string) => {
        setRegraftSearchTerm(term);
        if (!regraftModalData) return;
        setIsLoadingRegraftSearch(true);
        try {
            const data = await fetchGraphQL(SEARCH_OFFICIAL_PRODUCTS, { term: term.trim() || undefined, take: 20 });
            const items = (data?.searchOfficialProducts?.items || []).filter((p: any) => String(p.id) !== String(regraftModalData.currentProduct.id));
            setRegraftSearchResults(items);
        } catch (err) {
            console.error('Error searching products for regraft:', err);
        } finally {
            setIsLoadingRegraftSearch(false);
        }
    };

    const handleConfirmRegraft = async () => {
        if (!regraftModalData || !selectedTargetProduct) return;
        const variantId = regraftModalData.variant?.id || regraftModalData.offer?.productVariant?.id || regraftModalData.currentProduct?.variants?.[0]?.id;
        const offerId = regraftModalData.offer?.id;

        if (!variantId && !offerId) {
            alert('Déclinaison ou offre introuvable');
            return;
        }

        setIsSubmittingRegraft(true);
        try {
            let successMessage = '';
            if (offerId && selectedTargetVariantId) {
                // Individual offer re-assignment to target variant
                await fetchGraphQL(REASSIGN_OFFER_TO_TARGET_VARIANT, {
                    sourceOfferId: offerId,
                    targetVariantId: selectedTargetVariantId,
                    deleteSourceVariantIfEmpty: true,
                });
                successMessage = `L'offre commerciale du vendeur a été rattachée avec succès à la déclinaison officielle #${selectedTargetVariantId} sous "${selectedTargetProduct.name}" !`;
            } else if (selectedTargetVariantId && variantId) {
                // Direct anti-duplicate fusion: source variant merged into target variant, all offers re-linked, source deleted
                await fetchGraphQL(MERGE_VARIANT_INTO_TARGET_VARIANT, {
                    sourceVariantId: variantId,
                    targetVariantId: selectedTargetVariantId,
                });
                successMessage = `Déclinaison fusionnée avec succès sur la variante officielle #${selectedTargetVariantId} sous "${selectedTargetProduct.name}" ! Le doublon et son produit source ont été nettoyés.`;
            } else if (variantId) {
                await fetchGraphQL(REASSIGN_VARIANT_TO_PRODUCT, {
                    variantId,
                    targetProductId: selectedTargetProduct.id,
                });
                successMessage = `Déclinaison transférée avec succès sous "${selectedTargetProduct.name}" !`;
            } else {
                alert('Veuillez sélectionner une déclinaison cible.');
                setIsSubmittingRegraft(false);
                return;
            }

            const currentProdId = regraftModalData.currentProduct?.id;
            const targetProdId = selectedTargetProduct.id;

            // Immediately close modal and unfreeze UI so the user does NOT get stuck on "Transfert en cours..."
            setRegraftModalData(null);
            setSelectedTargetProduct(null);
            setSelectedTargetVariantId(null);
            setIsSubmittingRegraft(false);

            if (successMessage) {
                alert(successMessage);
            }

            // Invalidate products query in background
            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });

            // Refresh offers in background
            if (currentProdId) {
                fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: currentProdId }).then(currentData => {
                    if (currentData?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [currentProdId]: currentData.sellerOffersForProduct }));
                    }
                });
            }
            if (targetProdId) {
                fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: targetProdId }).then(targetData => {
                    if (targetData?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [targetProdId]: targetData.sellerOffersForProduct }));
                    }
                });
            }
        } catch (err: any) {
            console.error('Error regrafting variant to product:', err);
            alert('Erreur lors du transfert : ' + err.message);
            setIsSubmittingRegraft(false);
        }
    };

    const handleCreateOfficialAndRegraft = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!regraftModalData) return;
        const variantId = regraftModalData.variant?.id || regraftModalData.offer?.productVariant?.id;
        if (!variantId) {
            alert('ID de déclinaison introuvable.');
            return;
        }

        if (!regraftNewTitle.trim()) {
            alert('Veuillez renseigner le nom de la nouvelle fiche officielle.');
            return;
        }

        setIsSubmittingRegraft(true);
        try {
            const data = await fetchGraphQL(CREATE_OFFICIAL_PRODUCT_FROM_VARIANT, {
                variantId,
                name: regraftNewTitle.trim(),
                slug: regraftNewSlug.trim() || undefined,
                shortDescription: regraftNewShortDesc.trim() || undefined,
                description: regraftNewDesc.trim() || undefined,
                officialSku: regraftNewSku.trim() || undefined,
                ean: regraftNewEan.trim() || undefined,
                collectionIds: regraftNewCollectionIds.length > 0 ? regraftNewCollectionIds : undefined,
                facetValueIds: regraftNewFacetValueIds.length > 0 ? regraftNewFacetValueIds : undefined,
                approveOffer: regraftNewApproveOffer,
            });

            const currentProdId = regraftModalData.currentProduct?.id;
            const newProductName = data?.createOfficialProductFromVariant?.name || regraftNewTitle;

            // Immediately close modal and unfreeze UI
            setRegraftModalData(null);
            setIsSubmittingRegraft(false);

            alert(`Nouvelle fiche officielle "${newProductName}" créée avec succès et déclinaison rattachée !`);

            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            if (currentProdId) {
                fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: currentProdId }).then(currentData => {
                    if (currentData?.sellerOffersForProduct) {
                        setOffersMap(prev => ({ ...prev, [currentProdId]: currentData.sellerOffersForProduct }));
                    }
                });
            }
        } catch (err: any) {
            console.error('Error creating official product from variant:', err);
            alert('Erreur lors de la création de la fiche : ' + err.message);
            setIsSubmittingRegraft(false);
        }
    };

    // Handler for SuperAdmin Option Groups & Values Configuration on a Variant
    const handleSaveVariantOptions = async (
        variantId: string,
        options: Array<{ groupName: string; valueName: string }>,
        productId?: string
    ) => {
        setIsSavingVariantOptions(true);
        try {
            const validOptions = options
                .map(o => ({ groupName: o.groupName.trim(), valueName: o.valueName.trim() }))
                .filter(o => o.groupName.length > 0 && o.valueName.length > 0);

            await fetchGraphQL(ADMIN_CONFIGURE_VARIANT_OPTIONS, {
                variantId,
                options: validOptions
            });

            await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
            if (productId) {
                const freshOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId });
                if (freshOffers?.sellerOffersForProduct) {
                    setOffersMap(prev => ({ ...prev, [productId]: freshOffers.sellerOffersForProduct }));
                }
            }
            setEditingVariantOptions(null);
            if (selectedDeclinationForDetails) {
                setSelectedDeclinationForDetails(null);
            }
            alert('Groupes d\'options et attributs de la variante enregistrés avec succès !');
        } catch (err: any) {
            console.error('Error configuring variant options:', err);
            alert(`Erreur configuration options : ${err.message}`);
        } finally {
            setIsSavingVariantOptions(false);
        }
    };

    // Marketplace Settings (Minimum Price & Stock) Mutation
    const [minPriceInput, setMinPriceInput] = useState<string>('');
    const [minStockInput, setMinStockInput] = useState<string>('');
    const [isSavingSettings, setIsSavingSettings] = useState(false);

    const settingsMutation = useMutation({
        mutationFn: (values: { price: number; stock: number }) => fetchGraphQL(UPDATE_GLOBAL_SETTINGS, {
            input: {
                customFields: {
                    minimumMarketplacePrice: values.price,
                    minimumMarketplaceStock: values.stock,
                },
            },
        }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['globalSettings'] });
            setIsSavingSettings(false);
            alert('Paramètres marketplace (Prix et Stock minimum) mis à jour avec succès !');
        },
        onError: (err: any) => {
            setIsSavingSettings(false);
            alert('Erreur: ' + err.message);
        },
    });

    const handleSaveSettings = (e: React.FormEvent) => {
        e.preventDefault();
        setIsSavingSettings(true);
        settingsMutation.mutate({
            price: Number(minPriceInput !== '' ? minPriceInput : minPrice),
            stock: Number(minStockInput !== '' ? minStockInput : minStock),
        });
    };

    return (
        <div style={{ fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#0f172a', padding: '24px', maxWidth: '1600px', margin: '0 auto' }}>
            
            {/* ── 1. HEADER & ACTIONS ── */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px', marginBottom: '24px' }}>
                <div>
                    <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 800, letterSpacing: '-0.02em', color: '#0f172a' }}>
                        Gestion du Catalogue &amp; Offres Vendeurs
                    </h1>
                    <p style={{ margin: '3px 0 0 0', fontSize: '13px', color: '#64748b', fontWeight: 500 }}>
                        Supervision du catalogue officiel Ahizan, modération des propositions et raccordement des offres marchands.
                    </p>
                </div>

                {/* Navigation Onglets */}
                <div style={{ display: 'flex', gap: '4px', background: '#f1f5f9', padding: '4px', borderRadius: '10px', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                    <button
                        onClick={() => handleTabChange('all')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            background: activeTab === 'all' ? '#0f172a' : 'transparent',
                            color: activeTab === 'all' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'all' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        Toutes les fiches ({metrics.totalProducts})
                    </button>
                    <button
                        onClick={() => handleTabChange('official')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            background: activeTab === 'official' ? '#0f172a' : 'transparent',
                            color: activeTab === 'official' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'official' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        Catalogue Officiel Ahizan ({metrics.officialCount})
                    </button>
                    <button
                        onClick={() => handleTabChange('vendor_proposals')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            background: activeTab === 'vendor_proposals' ? '#0f172a' : 'transparent',
                            color: activeTab === 'vendor_proposals' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'vendor_proposals' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        Propositions Vendeurs ({metrics.vendorProposalCount})
                    </button>
                    <button
                        onClick={() => handleTabChange('pending')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                            background: activeTab === 'pending' ? '#0f172a' : 'transparent',
                            color: activeTab === 'pending' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'pending' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        À valider
                        {metrics.pendingProducts > 0 && (
                            <span style={{ background: '#dc2626', color: '#ffffff', fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '8px' }}>
                                {metrics.pendingProducts}
                            </span>
                        )}
                    </button>
                    <button
                        onClick={() => handleTabChange('unvalidated_variants')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                            background: activeTab === 'unvalidated_variants' ? '#0f172a' : 'transparent',
                            color: activeTab === 'unvalidated_variants' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'unvalidated_variants' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        Variants non validés
                        {metrics.unvalidatedVariantsCount > 0 && (
                            <span style={{ background: '#d97706', color: '#ffffff', fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '8px' }}>
                                {metrics.unvalidatedVariantsCount}
                            </span>
                        )}
                    </button>
                    <button
                        onClick={() => handleTabChange('options_governance')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            background: activeTab === 'options_governance' ? '#0f172a' : 'transparent',
                            color: activeTab === 'options_governance' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'options_governance' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        🧩 Gestion d&apos;options
                    </button>
                    <button
                        onClick={() => handleTabChange('settings')}
                        style={{
                            padding: '8px 16px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            background: activeTab === 'settings' ? '#0f172a' : 'transparent',
                            color: activeTab === 'settings' ? '#ffffff' : '#64748b',
                            boxShadow: activeTab === 'settings' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            transition: 'all 0.15s',
                        }}
                    >
                        Paramètres
                    </button>
                </div>
            </div>

            {/* ── 2. STATS OVERVIEW CARDS ── */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 20px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em' }}>Catalogue Officiel</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{metrics.officialCount}</div>
                    <div style={{ fontSize: '11px', color: '#16a34a', fontWeight: 600, marginTop: '2px' }}>Fiches mères actives</div>
                </div>
                <div style={{ background: metrics.pendingProducts > 0 ? '#fffbeb' : '#ffffff', border: metrics.pendingProducts > 0 ? '1px solid #fde68a' : '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 20px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: metrics.pendingProducts > 0 ? '#b45309' : '#64748b', letterSpacing: '0.05em' }}>En Attente d'Examen</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: metrics.pendingProducts > 0 ? '#d97706' : '#0f172a', marginTop: '4px' }}>{metrics.pendingProducts}</div>
                    <div style={{ fontSize: '11px', color: '#b45309', fontWeight: 600, marginTop: '2px' }}>Articles à valider ou raccorder</div>
                </div>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 20px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em' }}>Déclinaisons Totales</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{metrics.totalVariants}</div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, marginTop: '2px' }}>Variantes et offres actives</div>
                </div>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 20px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em' }}>Prix Minimum Garanti</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{minPrice.toLocaleString('fr-FR')} <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748b' }}>FCFA</span></div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, marginTop: '2px' }}>Seuil minimal autorisé à la vente</div>
                </div>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 20px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em' }}>Stock Minimum Requis</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{minStock} <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748b' }}>unité(s)</span></div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, marginTop: '2px' }}>Seuil minimal de stock par offre</div>
                </div>
            </div>

            {activeTab === 'options_governance' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', marginBottom: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                    <OptionGovernanceComponent />
                </div>
            )}

            {/* ── 3. TAB CONTENT: SETTINGS TAB ── */}
            {activeTab === 'settings' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', marginBottom: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                    <h2 style={{ fontSize: '16px', fontWeight: 800, margin: '0 0 12px 0', color: '#0f172a' }}>Configuration du Marché &amp; Règles de Validation</h2>
                    <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 20px 0', maxWidth: '650px' }}>
                        Définissez les seuils minimaux obligatoires (prix en FCFA et stock en unités) requis pour que les vendeurs marchands puissent publier des offres sur la marketplace Ahizan.
                    </p>
                    <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '600px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                                    Prix Minimum Garanti (FCFA) *
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        type="number"
                                        min="0"
                                        placeholder={minPrice.toString()}
                                        value={minPriceInput !== '' ? minPriceInput : minPrice}
                                        onChange={e => setMinPriceInput(e.target.value)}
                                        style={{ width: '100%', padding: '10px 48px 10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: 700, boxSizing: 'border-box' }}
                                    />
                                    <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '11px', fontWeight: 700, color: '#94a3b8' }}>
                                        FCFA
                                    </span>
                                </div>
                                <span style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                                    Tout prix ou prix soldé inférieur sera strictement rejeté.
                                </span>
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                                    Stock Minimum Requis (Unités) *
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        type="number"
                                        min="0"
                                        placeholder={minStock.toString()}
                                        value={minStockInput !== '' ? minStockInput : minStock}
                                        onChange={e => setMinStockInput(e.target.value)}
                                        style={{ width: '100%', padding: '10px 52px 10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: 700, boxSizing: 'border-box' }}
                                    />
                                    <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '11px', fontWeight: 700, color: '#94a3b8' }}>
                                        unités
                                    </span>
                                </div>
                                <span style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                                    Quantité minimale en stock requise pour activer une déclinaison.
                                </span>
                            </div>
                        </div>

                        <div>
                            <button
                                type="submit"
                                disabled={isSavingSettings}
                                style={{ padding: '11px 24px', borderRadius: '8px', background: '#0f172a', color: '#ffffff', border: 'none', fontSize: '12px', fontWeight: 700, cursor: isSavingSettings ? 'not-allowed' : 'pointer' }}
                            >
                                {isSavingSettings ? 'Sauvegarde en cours...' : 'Enregistrer les seuils marketplace'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* ── 4. SEARCH & FILTER TOOLBAR ── */}
            {activeTab !== 'settings' && activeTab !== 'options_governance' && (
                <>
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', marginBottom: '12px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', boxShadow: '0 1px 2px rgba(0,0,0,0.02)' }}>
                        {/* Search Input */}
                        <div style={{ flex: '1 1 220px', minWidth: '200px', position: 'relative' }}>
                            <input
                                type="text"
                                placeholder="Rechercher par nom, SKU, #ID, vendeur ou attribut..."
                                value={searchTerm}
                                onChange={e => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                                style={{ width: '100%', padding: '9px 32px 9px 12px', borderRadius: '8px', border: searchTerm ? '1.5px solid #2563eb' : '1px solid #cbd5e1', fontSize: '12px', background: '#f8fafc', boxSizing: 'border-box' }}
                            />
                            {searchTerm && (
                                <span
                                    onClick={() => { setSearchTerm(''); setCurrentPage(1); }}
                                    style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8', cursor: 'pointer' }}
                                    title="Effacer la recherche"
                                >
                                    ✕
                                </span>
                            )}
                        </div>

                        {/* Searchable Vendor Filter */}
                        <SearchableVendorFilter
                            vendors={vendors}
                            selectedVendor={selectedVendor}
                            onChange={val => {
                                setSelectedVendor(val);
                                setCurrentPage(1);
                            }}
                            vendorProductCounts={vendorProductCounts}
                            officialCount={metrics.officialCount}
                        />

                        {/* Category Filter */}
                        <div style={{ minWidth: '150px' }}>
                            <select
                                value={selectedCategory}
                                onChange={e => { setSelectedCategory(e.target.value); setCurrentPage(1); }}
                                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: selectedCategory !== 'all' ? '1.5px solid #2563eb' : '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, background: selectedCategory !== 'all' ? '#eff6ff' : '#f8fafc', color: selectedCategory !== 'all' ? '#1e40af' : '#334155', cursor: 'pointer' }}
                            >
                                <option value="all">Toutes les catégories</option>
                                {collections.map((c: any) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                        </div>

                        {/* Status Filter */}
                        <div style={{ minWidth: '135px' }}>
                            <select
                                value={selectedStatus}
                                onChange={e => { setSelectedStatus(e.target.value); setCurrentPage(1); }}
                                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: selectedStatus !== 'all' ? '1.5px solid #2563eb' : '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, background: selectedStatus !== 'all' ? '#eff6ff' : '#f8fafc', color: selectedStatus !== 'all' ? '#1e40af' : '#334155', cursor: 'pointer' }}
                            >
                                <option value="all">Tous les statuts</option>
                                <option value="approved">✅ Validé (En ligne)</option>
                                <option value="pending">⏳ En attente (Modération)</option>
                                <option value="rejected">❌ Rejeté</option>
                            </select>
                        </div>

                        {/* Promotion Filter */}
                        <div style={{ minWidth: '145px' }}>
                            <select
                                value={selectedPromotion}
                                onChange={e => { setSelectedPromotion(e.target.value as any); setCurrentPage(1); }}
                                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: selectedPromotion !== 'all' ? '1.5px solid #ea580c' : '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, background: selectedPromotion !== 'all' ? '#fff7ed' : '#f8fafc', color: selectedPromotion !== 'all' ? '#c2410c' : '#334155', cursor: 'pointer' }}
                            >
                                <option value="all">Toutes les offres</option>
                                <option value="on_promo">🔥 En promotion vendeur</option>
                                <option value="regular">🏷️ Prix standard</option>
                            </select>
                        </div>

                        {/* Sort Selector */}
                        <div style={{ minWidth: '160px' }}>
                            <select
                                value={sortBy}
                                onChange={e => { setSortBy(e.target.value as any); setCurrentPage(1); }}
                                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, background: '#f8fafc', color: '#0f172a', cursor: 'pointer' }}
                            >
                                <option value="created_desc">Trier : Plus récents</option>
                                <option value="created_asc">Trier : Plus anciens</option>
                                <option value="promo_first">Trier : 🔥 Promos en premier</option>
                                <option value="name_asc">Trier : Nom (A - Z)</option>
                                <option value="name_desc">Trier : Nom (Z - A)</option>
                                <option value="price_asc">Trier : Prix croissant</option>
                                <option value="price_desc">Trier : Prix décroissant</option>
                                <option value="variants_desc">Trier : Déclinaisons</option>
                            </select>
                        </div>
                    </div>

                    {/* Active Filters Summary Chips Bar */}
                    {(selectedVendor !== 'all' || selectedCategory !== 'all' || selectedStatus !== 'all' || selectedPromotion !== 'all' || searchTerm.trim() !== '') && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '10px', padding: '8px 14px', marginBottom: '14px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '11px', color: '#475569' }}>
                                <span style={{ fontWeight: 700, color: '#0f172a' }}>Filtres actifs :</span>
                                {selectedVendor !== 'all' && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#dbeafe', color: '#1e40af', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                                        Boutique : {selectedVendor === 'ahizan_official' ? 'Catalogue Officiel' : (vendors.find(v => String(v.id) === String(selectedVendor))?.name || `#${selectedVendor}`)}
                                        <span onClick={() => { setSelectedVendor('all'); setCurrentPage(1); }} style={{ cursor: 'pointer', marginLeft: '2px' }}>✕</span>
                                    </span>
                                )}
                                {selectedCategory !== 'all' && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#e0e7ff', color: '#3730a3', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                                        Catégorie : {collections.find(c => String(c.id) === String(selectedCategory))?.name || selectedCategory}
                                        <span onClick={() => { setSelectedCategory('all'); setCurrentPage(1); }} style={{ cursor: 'pointer', marginLeft: '2px' }}>✕</span>
                                    </span>
                                )}
                                {selectedStatus !== 'all' && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#fef3c7', color: '#92400e', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                                        Statut : {selectedStatus === 'approved' ? 'Validé' : (selectedStatus === 'pending' ? 'En attente' : 'Rejeté')}
                                        <span onClick={() => { setSelectedStatus('all'); setCurrentPage(1); }} style={{ cursor: 'pointer', marginLeft: '2px' }}>✕</span>
                                    </span>
                                )}
                                {selectedPromotion !== 'all' && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#ffedd5', color: '#9a3412', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                                        {selectedPromotion === 'on_promo' ? '🔥 En promotion' : '🏷️ Prix standard'}
                                        <span onClick={() => { setSelectedPromotion('all'); setCurrentPage(1); }} style={{ cursor: 'pointer', marginLeft: '2px' }}>✕</span>
                                    </span>
                                )}
                                {searchTerm.trim() !== '' && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#f1f5f9', color: '#334155', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                                        Recherche : "{searchTerm}"
                                        <span onClick={() => { setSearchTerm(''); setCurrentPage(1); }} style={{ cursor: 'pointer', marginLeft: '2px' }}>✕</span>
                                    </span>
                                )}
                                <span style={{ color: '#64748b', marginLeft: '6px' }}>
                                    ({filteredProducts.length} résultat{filteredProducts.length > 1 ? 's' : ''})
                                </span>
                            </div>

                            <button
                                onClick={() => {
                                    setSelectedVendor('all');
                                    setSelectedCategory('all');
                                    setSelectedStatus('all');
                                    setSelectedPromotion('all');
                                    setSearchTerm('');
                                    setCurrentPage(1);
                                }}
                                style={{ background: 'transparent', border: 'none', color: '#ef4444', fontSize: '11px', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}
                            >
                                Tout réinitialiser
                            </button>
                        </div>
                    )}

                    {/* Active Boutique Informational Banner */}
                    {selectedVendor !== 'all' && selectedVendor !== 'ahizan_official' && (() => {
                        const vObj = vendors.find(v => String(v.id) === String(selectedVendor));
                        const totalVendorProds = vendorProductCounts[selectedVendor] || 0;
                        return (
                            <div style={{
                                background: 'linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)',
                                border: '1px solid #bfdbfe',
                                borderRadius: '12px',
                                padding: '12px 18px',
                                marginBottom: '16px',
                                display: 'flex',
                                flexWrap: 'wrap',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '12px',
                                boxShadow: '0 1px 3px rgba(37,99,235,0.05)',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                    {vObj?.logo?.preview ? (
                                        <img src={vObj.logo.preview} alt="" style={{ width: '38px', height: '38px', borderRadius: '50%', objectFit: 'cover', border: '2px solid #3b82f6' }} />
                                    ) : (
                                        <div style={{ width: '38px', height: '38px', borderRadius: '50%', background: '#2563eb', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', fontWeight: 800 }}>
                                            {vObj?.name?.charAt(0).toUpperCase() || '🏪'}
                                        </div>
                                    )}
                                    <div>
                                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#1e3a8a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            Boutique filtrée : {vObj?.name || `Vendeur #${selectedVendor}`}
                                            <span style={{ fontSize: '11px', background: '#dbeafe', color: '#1e40af', padding: '1px 8px', borderRadius: '999px', fontWeight: 700 }}>
                                                ID: #{selectedVendor}
                                            </span>
                                            {vObj?.zone && (
                                                <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                                                    📍 {vObj.zone}
                                                </span>
                                            )}
                                        </div>
                                        <div style={{ fontSize: '12px', color: '#2563eb', marginTop: '2px', fontWeight: 600 }}>
                                            {filteredProducts.length} produit(s) affiché(s) sur {totalVendorProds} article(s) rattaché(s) à cette boutique
                                        </div>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    {activeTab !== 'all' && (
                                        <button
                                            onClick={() => setActiveTab('all')}
                                            style={{ padding: '6px 12px', borderRadius: '6px', background: '#ffffff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            🌐 Voir tout le catalogue ({totalVendorProds})
                                        </button>
                                    )}
                                    <button
                                        onClick={() => { setSelectedVendor('all'); setCurrentPage(1); }}
                                        style={{ padding: '6px 12px', borderRadius: '6px', background: '#fee2e2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                    >
                                        ✕ Retirer le filtre boutique
                                    </button>
                                </div>
                            </div>
                        );
                    })()}
                </>
            )}

            {/* ── 5. PRODUCTS MASTER-DETAIL TABLE ── */}
            {activeTab !== 'settings' && activeTab !== 'options_governance' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                    {isLoadingProducts ? (
                        <div style={{ padding: '50px', textAlign: 'center', color: '#64748b', fontSize: '13px', fontWeight: 600 }}>
                            Chargement des produits en cours...
                        </div>
                    ) : productsError ? (
                        <div style={{ padding: '30px', textAlign: 'center', color: '#ef4444', fontSize: '13px', fontWeight: 700 }}>
                            Erreur de chargement : {(productsError as Error).message}
                        </div>
                    ) : sortedProducts.length === 0 ? (
                        <div style={{ padding: '50px', textAlign: 'center', color: '#64748b' }}>
                            <h3 style={{ margin: '0 0 4px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>Aucun produit dans cette section</h3>
                            <p style={{ margin: 0, fontSize: '12px', color: '#94a3b8' }}>Ajustez vos filtres de recherche ou sélectionnez un autre onglet.</p>
                        </div>
                    ) : (
                        <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                                <thead>
                                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                        <th style={{ padding: '12px 18px', width: '36px' }}></th>
                                        <th style={{ padding: '12px 18px' }}>Produit</th>
                                        <th style={{ padding: '12px 18px' }}>Catégorie</th>
                                        <th style={{ padding: '12px 18px' }}>Vendeur Marchand</th>
                                        <th style={{ padding: '12px 18px' }}>Déclinaisons / Offres</th>
                                        <th style={{ padding: '12px 18px' }}>Statut</th>
                                        <th style={{ padding: '12px 18px', textAlign: 'right' }}>Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {paginatedProducts.map((product) => {
                                        const isExpanded = expandedProductId === product.id;
                                        const approvalStatus = product.customFields?.approvalStatus || 'approved';
                                        const isPending = approvalStatus === 'pending';
                                        const isRejected = approvalStatus === 'rejected';
                                        const vendorName = product.customFields?.vendor?.name || 'Catalogue Ahizan';
                                        const mainVariant = product.variants?.[0];

                                        return (
                                            <React.Fragment key={product.id}>
                                                <tr
                                                    style={{
                                                        borderBottom: isExpanded ? 'none' : '1px solid #f1f5f9',
                                                        background: isExpanded ? '#f8fafc' : '#ffffff',
                                                        transition: 'background 0.15s',
                                                    }}
                                                >
                                                    {/* Expand Toggle */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        <button
                                                            onClick={() => handleToggleExpandProduct(product.id)}
                                                            style={{
                                                                background: isExpanded ? '#0f172a' : '#f1f5f9',
                                                                color: isExpanded ? '#ffffff' : '#475569',
                                                                border: 'none', borderRadius: '6px', width: '24px', height: '24px',
                                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                                cursor: 'pointer', fontSize: '10px', fontWeight: 800
                                                            }}
                                                            title="Afficher les déclinaisons rattachées"
                                                        >
                                                            {isExpanded ? '▼' : '▶'}
                                                        </button>
                                                    </td>

                                                    {/* Product Identity */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                            {product.featuredAsset?.preview ? (
                                                                <img
                                                                    src={product.featuredAsset.preview}
                                                                    alt={product.name}
                                                                    style={{ width: '42px', height: '42px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #e2e8f0' }}
                                                                />
                                                            ) : (
                                                                <div style={{ width: '42px', height: '42px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 700, color: '#64748b' }}>
                                                                    IMG
                                                                </div>
                                                            )}
                                                            <div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                    <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{product.name}</span>
                                                                    {product.customFields?.vendor ? (
                                                                        <span style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 700 }}>
                                                                            Proposition Vendeur
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ background: '#e0e7ff', color: '#3730a3', border: '1px solid #c7d2fe', padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 700 }}>
                                                                            Catalogue Officiel Ahizan
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div style={{ fontSize: '11px', color: '#94a3b8', fontFamily: 'monospace', marginTop: '2px' }}>
                                                                    ID: #{product.id} • SKU: {mainVariant?.sku || 'N/A'} • /{product.slug}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Category */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        {product.collections && product.collections.length > 0 ? (
                                                            <span style={{ background: '#f1f5f9', color: '#334155', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 600 }}>
                                                                {product.collections[0].name}
                                                            </span>
                                                        ) : (
                                                            <span style={{ color: '#94a3b8', fontSize: '11px' }}>Non classé</span>
                                                        )}
                                                    </td>

                                                    {/* Vendor */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            {product.customFields?.vendor?.logo?.preview ? (
                                                                <img src={product.customFields.vendor.logo.preview} alt="" style={{ width: '20px', height: '20px', borderRadius: '50%', objectFit: 'cover' }} />
                                                            ) : null}
                                                            <span style={{ fontWeight: 600, color: product.customFields?.vendor ? '#0f172a' : '#2563eb' }}>
                                                                {vendorName}
                                                            </span>
                                                        </div>
                                                    </td>

                                                    {/* Variants Count & Base Price */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        <div>
                                                            <span style={{ fontWeight: 700, color: '#0f172a' }}>{product.variants?.length ?? 0} déclinaison(s)</span>
                                                            <div style={{ fontSize: '11px', color: '#16a34a', fontWeight: 700 }}>
                                                                {mainVariant?.price ? `${Math.round(mainVariant.price).toLocaleString('fr-FR')} FCFA` : 'Sur offre'}
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* Status Badge */}
                                                    <td style={{ padding: '12px 18px' }}>
                                                        {product.customFields?.approvalStatus === 'draft' ? (
                                                            <span style={{ background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                Brouillon
                                                            </span>
                                                        ) : (product.customFields?.approvalStatus === 'correction_requested' || product.customFields?.approvalStatus === 'needs_information') ? (
                                                            <span style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                Correction demandée
                                                            </span>
                                                        ) : isPending ? (
                                                            <span style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                En attente
                                                            </span>
                                                        ) : isRejected ? (
                                                            <span style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                Rejeté
                                                            </span>
                                                        ) : product.customFields?.approvalStatus === 'suspended' ? (
                                                            <span style={{ background: '#ffedd5', color: '#9a3412', border: '1px solid #fed7aa', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                Suspendu
                                                            </span>
                                                        ) : (
                                                            <span style={{ background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                Validé
                                                            </span>
                                                        )}
                                                    </td>

                                                    {/* Clean Action Column */}
                                                    <td style={{ padding: '12px 18px', textAlign: 'right' }}>
                                                        {activeTab === 'official' ? (
                                                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
                                                                <button
                                                                    onClick={() => handleOpenEditProduct(product)}
                                                                    style={{
                                                                        padding: '7px 14px',
                                                                        borderRadius: '8px',
                                                                        background: '#0f172a',
                                                                        color: '#ffffff',
                                                                        border: 'none',
                                                                        fontSize: '12px',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                    }}
                                                                >
                                                                    Modifier
                                                                </button>
                                                                <button
                                                                    onClick={async () => {
                                                                        const reason = prompt(`Motif de suspension pour "${product.name}" (notifié au vendeur) :`, 'Correction requise sur la fiche ou les offres.');
                                                                        if (reason === null) return;
                                                                        try {
                                                                            await fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                                                                                id: product.id,
                                                                                status: 'suspended',
                                                                                rejectionReason: reason.trim() || 'Produit suspendu par l\'administration.',
                                                                                convertToOfficialCatalog: false,
                                                                            });
                                                                            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                                                                            alert(`Produit #${product.id} suspendu.`);
                                                                        } catch (err: any) {
                                                                            alert('Erreur lors de la suspension : ' + err.message);
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        padding: '7px 12px',
                                                                        borderRadius: '8px',
                                                                        background: '#ffedd5',
                                                                        color: '#9a3412',
                                                                        border: '1px solid #fed7aa',
                                                                        fontSize: '12px',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                    }}
                                                                    title="Suspendre ce produit et notifier le vendeur"
                                                                >
                                                                    ⏸️ Suspendre
                                                                </button>
                                                                <button
                                                                    onClick={() => {
                                                                        if (confirm(`Êtes-vous sûr de vouloir supprimer définitivement le produit "${product.name}" ? Toutes les offres et déclinaisons vendeurs greffées à ce produit seront également supprimées.`)) {
                                                                            deleteMutation.mutate(product.id);
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        padding: '7px 14px',
                                                                        borderRadius: '8px',
                                                                        background: '#dc2626',
                                                                        color: '#ffffff',
                                                                        border: 'none',
                                                                        fontSize: '12px',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                    }}
                                                                >
                                                                    Supprimer
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
                                                                <button
                                                                    onClick={() => {
                                                                        setAiAssistantProductId(product.id);
                                                                        setIsAiAssistantOpen(true);
                                                                    }}
                                                                    style={{
                                                                        padding: '8px 14px',
                                                                        borderRadius: '8px',
                                                                        background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                                                                        color: '#ffffff',
                                                                        border: 'none',
                                                                        fontSize: '12px',
                                                                        fontWeight: 800,
                                                                        cursor: 'pointer',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '5px',
                                                                        boxShadow: '0 2px 6px rgba(99, 102, 241, 0.3)',
                                                                        transition: 'transform 0.15s ease'
                                                                    }}
                                                                    title="Auditer et normaliser avec le Copilote Ahizan AI"
                                                                >
                                                                    <span>✨</span> Ahizan AI
                                                                </button>
                                                                <button
                                                                    onClick={() => handleOpenReview(product)}
                                                                    style={{
                                                                        padding: '8px 16px',
                                                                        borderRadius: '8px',
                                                                        background: '#0f172a',
                                                                        color: '#ffffff',
                                                                        border: 'none',
                                                                        fontSize: '12px',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                        transition: 'background 0.15s ease'
                                                                    }}
                                                                >
                                                                    Examiner
                                                                </button>
                                                                <button
                                                                    onClick={() => {
                                                                        if (confirm(`Êtes-vous sûr de vouloir supprimer définitivement la proposition "${product.name}" ?`)) {
                                                                            deleteMutation.mutate(product.id);
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        padding: '8px 14px',
                                                                        borderRadius: '8px',
                                                                        background: '#dc2626',
                                                                        color: '#ffffff',
                                                                        border: 'none',
                                                                        fontSize: '12px',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                        transition: 'background 0.15s ease'
                                                                    }}
                                                                    title="Supprimer cette proposition de produit"
                                                                >
                                                                    Supprimer
                                                                </button>
                                                            </div>
                                                        )}
                                                    </td>
                                                </tr>

                                                {/* ── EXPANDED DETAILS: SELLER OFFERS & VARIANTS MATRIX ── */}
                                                {isExpanded && (
                                                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                                        <td colSpan={7} style={{ padding: '0 20px 20px 20px' }}>
                                                            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px', marginTop: '4px', display: 'grid', gap: '16px' }}>
                                                                
                                                                {/* 1. SELLER OFFERS BREAKDOWN WITH MODERATION & COMMENTS */}
                                                                <div>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                                                                        <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                            <span>🏪</span> Offres des Vendeurs Greffées sur ce Produit ({offersMap[product.id]?.length || 0})
                                                                        </div>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                            <button
                                                                                type="button"
                                                                                onClick={async () => {
                                                                                    try {
                                                                                        await fetchGraphQL(ADMIN_SYNC_PRODUCT_VARIANT_NAMES, { productId: product.id });
                                                                                        const freshOffers = await fetchGraphQL(GET_SELLER_OFFERS_FOR_PRODUCT, { productId: product.id });
                                                                                        if (freshOffers?.sellerOffersForProduct) {
                                                                                            setOffersMap(prev => ({ ...prev, [product.id]: freshOffers.sellerOffersForProduct }));
                                                                                        }
                                                                                        await queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                                                                                        alert(`✨ Les noms des variantes et offres du produit #${product.id} ont été harmonisés avec succès !`);
                                                                                    } catch (e: any) {
                                                                                        alert(`Erreur harmonisation : ${e.message}`);
                                                                                    }
                                                                                }}
                                                                                style={{
                                                                                    padding: '4px 10px',
                                                                                    borderRadius: '6px',
                                                                                    border: '1px solid #cbd5e1',
                                                                                    background: '#ffffff',
                                                                                    color: '#475569',
                                                                                    fontSize: '11px',
                                                                                    fontWeight: 700,
                                                                                    cursor: 'pointer',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '4px'
                                                                                }}
                                                                                title="Harmonise automatiquement tous les intitulés des variantes pour porter le nom officiel du produit"
                                                                            >
                                                                                <span>🧹</span> Harmoniser Noms Déclinaisons
                                                                            </button>
                                                                            <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                                                Consultez les détails des offres, validez-les ou envoyez des remarques de correction aux vendeurs.
                                                                            </span>
                                                                        </div>
                                                                    </div>

                                                                    {loadingOffersProductId === product.id ? (
                                                                        <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                                                                            Chargement des offres vendeurs...
                                                                        </div>
                                                                    ) : !offersMap[product.id] || offersMap[product.id].length === 0 ? (
                                                                        <div style={{ padding: '16px', background: '#f8fafc', borderRadius: '8px', border: '1px dashed #cbd5e1', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                                                                            Aucun vendeur ne s'est encore greffé sur ce produit.
                                                                        </div>
                                                                    ) : (
                                                                        <div style={{ display: 'grid', gap: '10px' }}>
                                                                            {offersMap[product.id].map((offer: any) => {
                                                                                const offerPrice = Math.round(offer.price);
                                                                                const promoPrice = offer.promotionalPrice ? Math.round(offer.promotionalPrice) : null;
                                                                                const isCommenting = commentingOfferId === offer.id;
                                                                                const isCorrectionRequested = offer.status === 'correction_requested';
                                                                                const isRejectedOffer = offer.status === 'rejected';

                                                                                return (
                                                                                    <div 
                                                                                        key={offer.id}
                                                                                        style={{
                                                                                            padding: '14px',
                                                                                            background: isCorrectionRequested ? '#fffbeb' : '#f8fafc',
                                                                                            borderRadius: '10px',
                                                                                            border: isCorrectionRequested ? '1px solid #fcd34d' : '1px solid #e2e8f0',
                                                                                            fontSize: '12px',
                                                                                            display: 'grid',
                                                                                            gap: '10px'
                                                                                        }}
                                                                                    >
                                                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                                                                                            {/* Vendor Identity & Variant & Photo */}
                                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                                                {(() => {
                                                                                                    const offerImg = offer.featuredAsset?.preview || offer.productVariant?.featuredAsset?.preview || product.featuredAsset?.preview;
                                                                                                    const hasCustomVendorPhoto = !!offer.featuredAsset?.preview;
                                                                                                    return (
                                                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                                                                                            {offerImg ? (
                                                                                                                <div style={{ position: 'relative' }}>
                                                                                                                    <a href={offerImg} target="_blank" rel="noopener noreferrer" title="Cliquer pour voir la photo en grand">
                                                                                                                        <img 
                                                                                                                            src={offerImg} 
                                                                                                                            alt="Photo offre" 
                                                                                                                            style={{ width: '46px', height: '46px', borderRadius: '8px', objectFit: 'cover', border: hasCustomVendorPhoto ? '2px solid #10b981' : '1px solid #cbd5e1', background: '#ffffff' }} 
                                                                                                                        />
                                                                                                                    </a>
                                                                                                                    {hasCustomVendorPhoto && (
                                                                                                                        <span style={{ position: 'absolute', bottom: '-4px', right: '-4px', background: '#059669', color: '#ffffff', fontSize: '9px', fontWeight: 800, padding: '1px 3px', borderRadius: '4px', lineHeight: 1 }} title="Photo spécifique soumise par le vendeur">
                                                                                                                            📸
                                                                                                                        </span>
                                                                                                                    )}
                                                                                                                </div>
                                                                                                            ) : (
                                                                                                                <div style={{ width: '46px', height: '46px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#94a3b8', border: '1px dashed #cbd5e1' }}>
                                                                                                                    📦
                                                                                                                </div>
                                                                                                            )}
                                                                                                            {offer.vendor?.logo?.preview ? (
                                                                                                                <img src={offer.vendor.logo.preview} alt="" style={{ width: '24px', height: '24px', borderRadius: '50%', objectFit: 'cover', border: '1px solid #e2e8f0' }} title={`Boutique: ${offer.vendor?.name}`} />
                                                                                                            ) : (
                                                                                                                <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px' }} title="Vendeur">🏪</div>
                                                                                                            )}
                                                                                                        </div>
                                                                                                    );
                                                                                                })()}
                                                                                                <div>
                                                                                                    {(() => {
                                                                                                        const optNames = (offer.productVariant?.options || []).map((o: any) => o.name || o.code).filter(Boolean).join(' • ');
                                                                                                        const rawVariantName = offer.productVariant?.name || '';
                                                                                                        // If rawVariantName is empty or still contains old un-harmonized name, format cleanly with current product name
                                                                                                        const cleanVariantName = optNames ? `${product.name} – ${optNames}` : (rawVariantName || product.name);

                                                                                                        return (
                                                                                                            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                                                                <span>{offer.vendor?.name || 'Vendeur Marchand'}</span>
                                                                                                                <span style={{ fontWeight: 600, color: '#64748b', fontSize: '11px' }}>
                                                                                                                    • {cleanVariantName}
                                                                                                                </span>
                                                                                                                {offer.featuredAsset?.preview && (
                                                                                                                    <span style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '9px', fontWeight: 800, padding: '1px 5px', borderRadius: '4px' }}>
                                                                                                                        Photo Vendeur
                                                                                                                    </span>
                                                                                                                )}
                                                                                                            </div>
                                                                                                        );
                                                                                                    })()}

                                                                                                    {/* Badges d'options (Couleur, Taille, Volume...) */}
                                                                                                    {offer.productVariant?.options && offer.productVariant.options.length > 0 && (
                                                                                                        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '4px' }}>
                                                                                                            {offer.productVariant.options.map((opt: any, oIdx: number) => (
                                                                                                                <span
                                                                                                                    key={oIdx}
                                                                                                                    style={{
                                                                                                                        background: '#eff6ff',
                                                                                                                        border: '1px solid #bfdbfe',
                                                                                                                        color: '#1e40af',
                                                                                                                        fontSize: '10px',
                                                                                                                        fontWeight: 700,
                                                                                                                        padding: '1px 6px',
                                                                                                                        borderRadius: '5px'
                                                                                                                    }}
                                                                                                                >
                                                                                                                    {opt.group?.name || 'Option'}: <strong>{opt.name || opt.code}</strong>
                                                                                                                </span>
                                                                                                            ))}
                                                                                                        </div>
                                                                                                    )}

                                                                                                    <div style={{ fontSize: '11px', color: '#64748b', display: 'flex', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
                                                                                                        <span>SKU: <strong style={{ color: '#334155' }}>{offer.sku || offer.productVariant?.sku || 'N/A'}</strong></span>
                                                                                                        <span>Stock: <strong style={{ color: offer.stock > 0 ? '#16a34a' : '#dc2626' }}>{offer.stock} unité(s)</strong></span>
                                                                                                        <span>Livraison: <strong style={{ color: '#334155' }}>{offer.deliveryTimeValue} {offer.deliveryTimeUnit === 'HOURS' ? 'Heures' : 'Jours'}</strong></span>
                                                                                                        <span>État: <strong style={{ color: '#334155' }}>{offer.condition === 'NEW' ? 'Neuf' : 'Occasion'}</strong></span>
                                                                                                    </div>
                                                                                                </div>
                                                                                            </div>

                                                                                            {/* Price & Moderation Actions */}
                                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                                                                                                <div style={{ textAlign: 'right' }}>
                                                                                                    {promoPrice ? (
                                                                                                        <div>
                                                                                                            <span style={{ fontWeight: 900, color: '#dc2626', fontSize: '14px' }}>{promoPrice.toLocaleString('fr-FR')} FCFA</span>
                                                                                                            <span style={{ textDecoration: 'line-through', color: '#94a3b8', fontSize: '10px', marginLeft: '6px' }}>{offerPrice.toLocaleString('fr-FR')} FCFA</span>
                                                                                                        </div>
                                                                                                    ) : (
                                                                                                        <span style={{ fontWeight: 900, color: '#0f172a', fontSize: '14px' }}>{offerPrice.toLocaleString('fr-FR')} FCFA</span>
                                                                                                    )}
                                                                                                    <div>
                                                                                                        {isCorrectionRequested ? (
                                                                                                            <span style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', padding: '1px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 800 }}>
                                                                                                                ⚠️ Correction demandée
                                                                                                            </span>
                                                                                                        ) : isRejectedOffer ? (
                                                                                                            <span style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', padding: '1px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 800 }}>
                                                                                                                ✕ Rejetée
                                                                                                            </span>
                                                                                                        ) : offer.status === 'approved' ? (
                                                                                                            <span style={{ background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', padding: '1px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 800 }}>
                                                                                                                ✓ En ligne
                                                                                                            </span>
                                                                                                        ) : offer.status === 'disabled' ? (
                                                                                                            <span style={{ background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', padding: '1px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 800 }}>
                                                                                                                ⏸️ Désactivé
                                                                                                            </span>
                                                                                                        ) : (
                                                                                                            <span style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a', padding: '1px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 800 }}>
                                                                                                                ⏳ En attente
                                                                                                            </span>
                                                                                                        )}
                                                                                                    </div>
                                                                                                </div>

                                                                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                                                                    {offer.status === 'approved' ? (
                                                                                                        <>
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                disabled={isSavingOfferReview}
                                                                                                                onClick={() => handleReviewOffer(offer.id, product.id, 'disabled')}
                                                                                                                style={{ padding: '6px 10px', borderRadius: '6px', background: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                                title="Désactiver / Dévalider cette offre commerciale (masquée du Storefront)"
                                                                                                            >
                                                                                                                ⏸️ Désactiver
                                                                                                            </button>
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                disabled={isSavingOfferReview}
                                                                                                                onClick={() => handleReviewOffer(offer.id, product.id, 'rejected')}
                                                                                                                style={{ padding: '6px 10px', borderRadius: '6px', background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                                title="Rejeter et retirer cette offre commerciale"
                                                                                                            >
                                                                                                                ❌ Rejeter
                                                                                                            </button>
                                                                                                        </>
                                                                                                    ) : (
                                                                                                        <>
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                disabled={isSavingOfferReview}
                                                                                                                onClick={() => handleReviewOffer(offer.id, product.id, 'approved')}
                                                                                                                style={{ padding: '6px 10px', borderRadius: '6px', background: '#16a34a', color: '#ffffff', border: 'none', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                            >
                                                                                                                ✓ Valider &amp; Activer
                                                                                                            </button>
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                disabled={isSavingOfferReview}
                                                                                                                onClick={() => handleReviewOffer(offer.id, product.id, 'rejected')}
                                                                                                                style={{ padding: '6px 10px', borderRadius: '6px', background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                            >
                                                                                                                ❌ Rejeter
                                                                                                            </button>
                                                                                                        </>
                                                                                                    )}
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => setSelectedDeclinationForDetails({ ...offer, product })}
                                                                                                        style={{ padding: '6px 10px', borderRadius: '6px', background: '#f8fafc', color: '#334155', border: '1px solid #cbd5e1', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                                                                        title="Voir la photo et tous les détails complets de cette offre"
                                                                                                    >
                                                                                                        <span>👁️</span> Détails &amp; Photo
                                                                                                    </button>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => {
                                                                                                            const variantId = offer.productVariant?.id;
                                                                                                            if (!variantId) {
                                                                                                                alert('Variante non trouvée pour cette offre.');
                                                                                                                return;
                                                                                                            }
                                                                                                            const initialOpts = (offer.productVariant?.options || []).map((o: any) => ({
                                                                                                                groupName: o.group?.name || 'Option',
                                                                                                                valueName: o.name || o.code
                                                                                                            }));
                                                                                                            setEditingVariantOptions({
                                                                                                                variantId,
                                                                                                                variantName: offer.productVariant?.name || offer.sku,
                                                                                                                productName: product.name,
                                                                                                                productId: product.id,
                                                                                                                options: initialOpts.length > 0 ? initialOpts : [{ groupName: 'Couleur', valueName: '' }]
                                                                                                            });
                                                                                                        }}
                                                                                                        style={{ padding: '6px 10px', borderRadius: '6px', background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                                                                        title="Modifier les options & attributs (Couleur, Taille, Volume...) de cette variante"
                                                                                                    >
                                                                                                        <span>🎨</span> Options
                                                                                                    </button>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => {
                                                                                                            setCommentingOfferId(isCommenting ? null : offer.id);
                                                                                                            setOfferCommentInput(offer.rejectionReason || '');
                                                                                                        }}
                                                                                                        style={{ padding: '6px 10px', borderRadius: '6px', background: '#0f172a', color: '#ffffff', border: 'none', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                    >
                                                                                                        💬 Commenter
                                                                                                    </button>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => handleOpenRegraftModal(offer.productVariant, product, offer)}
                                                                                                        style={{ padding: '6px 10px', borderRadius: '6px', background: '#4f46e5', color: '#ffffff', border: 'none', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                                                                        title="Déplacer/Greffer cette déclinaison sous un autre produit officiel Ahizan"
                                                                                                    >
                                                                                                        🔗 Greffer ailleurs
                                                                                                    </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeleteSellerOffer(offer.id, product.id, offer.vendor?.name)}
                                                                style={{ padding: '6px 10px', borderRadius: '6px', background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                                title="Supprimer définitivement cette offre vendeur"
                                                            >
                                                                <span>🗑️</span> Supprimer
                                                            </button>
                                                                                                </div>
                                                                                            </div>
                                                                                        </div>

                                                                                        {/* Rejection Reason / Existing Comment */}
                                                                                        {offer.rejectionReason && !isCommenting && (
                                                                                            <div style={{ padding: '8px 12px', background: '#fffbeb', border: '1px solid #fef08a', borderRadius: '6px', fontSize: '11px', color: '#92400e' }}>
                                                                                                <strong>Remarque envoyée au vendeur :</strong> {offer.rejectionReason}
                                                                                            </div>
                                                                                        )}

                                                                                        {/* Inline Comment Box */}
                                                                                        {isCommenting && (
                                                                                            <div style={{ padding: '10px', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '8px', display: 'grid', gap: '8px' }}>
                                                                                                <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155' }}>
                                                                                                    Remarque / Correction demandée au vendeur :
                                                                                                </label>
                                                                                                <textarea
                                                                                                    rows={2}
                                                                                                    value={offerCommentInput}
                                                                                                    onChange={(e) => setOfferCommentInput(e.target.value)}
                                                                                                    placeholder="Ex: Merci d'ajuster le prix ou de fournir une photo plus claire pour cette déclinaison..."
                                                                                                    style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', boxSizing: 'border-box' }}
                                                                                                />
                                                                                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => setCommentingOfferId(null)}
                                                                                                        style={{ padding: '5px 10px', borderRadius: '6px', background: '#f1f5f9', color: '#475569', border: 'none', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                                                                    >
                                                                                                        Annuler
                                                                                                    </button>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        disabled={isSavingOfferReview || !offerCommentInput.trim()}
                                                                                                        onClick={() => handleReviewOffer(offer.id, product.id, 'correction_requested', offerCommentInput)}
                                                                                                        style={{ padding: '5px 12px', borderRadius: '6px', background: '#f59e0b', color: '#ffffff', border: 'none', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                                                    >
                                                                                                        Envoyer les corrections au vendeur ➔
                                                                                                    </button>
                                                                                                </div>
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                );
                                                                            })}
                                                                        </div>
                                                                    )}
                                                                </div>

                                                                {/* 2. BASE VARIANTS OVERVIEW (CENTRAL CATALOG STRUCTURE) */}
                                                                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '14px' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                                                                        <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#475569', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                            <span>🧬</span> Déclinaisons du Catalogue Central ({product.variants?.length || 0})
                                                                        </div>
                                                                        <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                                            Structure officielle Ahizan (les prix, stocks et photos réelles appartiennent aux offres vendeurs ci-dessus).
                                                                        </span>
                                                                    </div>
                                                                    <div style={{ display: 'grid', gap: '8px' }}>
                                                                        {product.variants?.map((v, vIdx) => {
                                                                            const initialOpts = (v.options || []).map((o: any) => ({
                                                                                groupName: o.group?.name || 'Option',
                                                                                valueName: o.name || o.code
                                                                            }));

                                                                            return (
                                                                                <div 
                                                                                    key={v.id || vIdx} 
                                                                                    style={{ 
                                                                                        display: 'flex', 
                                                                                        alignItems: 'center', 
                                                                                        justifyContent: 'space-between', 
                                                                                        padding: '10px 14px', 
                                                                                        background: '#f8fafc', 
                                                                                        borderRadius: '8px', 
                                                                                        border: '1px solid #e2e8f0', 
                                                                                        fontSize: '12px',
                                                                                        flexWrap: 'wrap',
                                                                                        gap: '10px'
                                                                                    }}
                                                                                >
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                                        <div style={{ width: '32px', height: '32px', borderRadius: '6px', background: '#e0e7ff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', color: '#4338ca', border: '1px solid #c7d2fe', flexShrink: 0 }} title="Déclinaison Catalogue Central">
                                                                                            🏷️
                                                                                        </div>
                                                                                        <div>
                                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                                                <span style={{ color: '#0f172a', fontWeight: 800 }}>{v.name || product.name}</span>
                                                                                                {v.options && v.options.length > 0 && (
                                                                                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                                                                        {v.options.map((opt: any, oIdx: number) => (
                                                                                                            <span
                                                                                                                key={oIdx}
                                                                                                                style={{
                                                                                                                    background: '#eff6ff',
                                                                                                                    color: '#1d4ed8',
                                                                                                                    border: '1px solid #bfdbfe',
                                                                                                                    padding: '1px 6px',
                                                                                                                    borderRadius: '4px',
                                                                                                                    fontSize: '10px',
                                                                                                                    fontWeight: 700
                                                                                                                }}
                                                                                                            >
                                                                                                                {opt.group?.name || 'Option'}: <strong>{opt.name || opt.code}</strong>
                                                                                                            </span>
                                                                                                        ))}
                                                                                                    </div>
                                                                                                )}
                                                                                            </div>
                                                                                            <div style={{ fontSize: '11px', color: '#64748b', display: 'flex', gap: '10px', marginTop: '2px', flexWrap: 'wrap' }}>
                                                                                                <span>SKU Catalogue : <strong style={{ color: '#334155', fontFamily: 'monospace' }}>{v.sku || 'N/A'}</strong></span>
                                                                                                <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>Prix, stock &amp; photos portés par les offres</span>
                                                                                            </div>
                                                                                        </div>
                                                                                    </div>

                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => {
                                                                                                setEditingVariantOptions({
                                                                                                    variantId: v.id,
                                                                                                    variantName: v.name || product.name,
                                                                                                    productName: product.name,
                                                                                                    productId: product.id,
                                                                                                    options: initialOpts.length > 0 ? initialOpts : [{ groupName: 'Couleur', valueName: '' }]
                                                                                                });
                                                                                            }}
                                                                                            style={{ padding: '5px 10px', borderRadius: '6px', background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                                                            title="Modifier les options & attributs de cette variante"
                                                                                        >
                                                                                            <span>🎨</span> Options
                                                                                        </button>
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={() => handleOpenRegraftModal(v, product)}
                                                                                            style={{ padding: '5px 10px', borderRadius: '6px', background: '#eef2ff', color: '#4f46e5', border: '1px solid #c7d2fe', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                                                                        >
                                                                                            🔗 Raccorder ailleurs
                                                                                        </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteProductVariant(v.id, product.id, v.name || product.name)}
                                                    style={{ padding: '5px 10px', borderRadius: '6px', background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                                    title="Supprimer définitivement cette déclinaison du catalogue central"
                                                >
                                                    <span>🗑️</span> Supprimer
                                                </button>
                                                                                    </div>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {/* ── PAGINATION BAR ── */}
                    {activeTab !== 'settings' && sortedProducts.length > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '12px' }}>
                            <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                                Affichage de <strong style={{ color: '#0f172a' }}>{(currentPage - 1) * itemsPerPage + 1}</strong> à <strong style={{ color: '#0f172a' }}>{Math.min(currentPage * itemsPerPage, sortedProducts.length)}</strong> sur <strong style={{ color: '#0f172a' }}>{sortedProducts.length}</strong> produits
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <select
                                    value={itemsPerPage}
                                    onChange={e => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                                    style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '11px', fontWeight: 600, background: '#ffffff', color: '#334155' }}
                                >
                                    <option value={10}>10 par page</option>
                                    <option value={25}>25 par page</option>
                                    <option value={50}>50 par page</option>
                                    <option value={100}>100 par page</option>
                                </select>

                                <button
                                    type="button"
                                    disabled={currentPage <= 1}
                                    onClick={() => setCurrentPage(1)}
                                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 700, cursor: currentPage <= 1 ? 'not-allowed' : 'pointer', opacity: currentPage <= 1 ? 0.4 : 1 }}
                                >
                                    « Premier
                                </button>
                                <button
                                    type="button"
                                    disabled={currentPage <= 1}
                                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 700, cursor: currentPage <= 1 ? 'not-allowed' : 'pointer', opacity: currentPage <= 1 ? 0.4 : 1 }}
                                >
                                    ‹ Précédent
                                </button>
                                
                                <span style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', padding: '0 4px' }}>
                                    Page {currentPage} / {totalPages} ({totalMarketplaceItems} résultats)
                                </span>

                                <button
                                    type="button"
                                    disabled={currentPage >= totalPages}
                                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 700, cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer', opacity: currentPage >= totalPages ? 0.4 : 1 }}
                                >
                                    Suivant ›
                                </button>
                                <button
                                    type="button"
                                    disabled={currentPage >= totalPages}
                                    onClick={() => setCurrentPage(totalPages)}
                                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 700, cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer', opacity: currentPage >= totalPages ? 0.4 : 1 }}
                                >
                                    Dernier »
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ── 6. UNIFIED 2-STEP MODERATION & CATALOG WIZARD MODAL ── */}
            {reviewProduct && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.7)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
                    <div style={{ background: '#ffffff', borderRadius: '24px', maxWidth: '850px', width: '100%', maxHeight: '92vh', overflowY: 'auto', padding: '28px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)', border: '1px solid #e2e8f0' }}>
                        
                        {/* Header & Stepper */}
                        <div style={{ borderBottom: '1px solid #e2e8f0', paddingBottom: '16px', marginBottom: '20px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 900, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span>⚖️</span> Modération &amp; Attribution Catalogue
                                    </h3>
                                    <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                                        Proposition soumise par : <strong style={{ color: '#0284c7' }}>{reviewProduct.customFields?.vendor?.name || 'Vendeur Marchand'}</strong>
                                    </p>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setAiAssistantProductId(reviewProduct.id);
                                            setIsAiAssistantOpen(true);
                                        }}
                                        style={{
                                            padding: '8px 16px',
                                            borderRadius: '10px',
                                            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                                            color: '#ffffff',
                                            border: 'none',
                                            fontSize: '13px',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                            boxShadow: '0 4px 10px rgba(99, 102, 241, 0.35)',
                                            transition: 'transform 0.15s ease'
                                        }}
                                        title="Ouvrir le copilote Ahizan AI pour auditer et générer la fiche officielle avec photos HD"
                                    >
                                        <span>✨</span> Utiliser Ahizan AI
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setReviewProduct(null)}
                                        style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '36px', height: '36px', cursor: 'pointer', fontSize: '15px', fontWeight: 800, color: '#64748b' }}
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>

                            {/* Stepper Navigation */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '16px' }}>
                                <div
                                    onClick={() => setReviewStep(1)}
                                    style={{
                                        padding: '10px 14px', borderRadius: '12px', cursor: 'pointer',
                                        background: reviewStep === 1 ? '#eff6ff' : '#f8fafc',
                                        border: reviewStep === 1 ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                        display: 'flex', alignItems: 'center', gap: '10px'
                                    }}
                                >
                                    <span style={{ width: '26px', height: '26px', borderRadius: '50%', background: reviewStep === 1 ? '#2563eb' : (reviewStep === 2 ? '#16a34a' : '#cbd5e1'), color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 800 }}>
                                        {reviewStep === 2 ? '✓' : '1'}
                                    </span>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 800, color: reviewStep === 1 ? '#1e40af' : '#475569' }}>Étape 1 : Fiche Mère / Catalogue</div>
                                        <div style={{ fontSize: '10px', color: '#64748b' }}>Structuration du produit officiel Ahizan</div>
                                    </div>
                                </div>

                                <div
                                    onClick={() => {
                                        if (createdOfficialProduct || reviewStep === 2) setReviewStep(2);
                                    }}
                                    style={{
                                        padding: '10px 14px', borderRadius: '12px',
                                        cursor: createdOfficialProduct || reviewStep === 2 ? 'pointer' : 'not-allowed',
                                        background: reviewStep === 2 ? '#f0fdf4' : '#f8fafc',
                                        border: reviewStep === 2 ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                        opacity: (createdOfficialProduct || reviewStep === 2) ? 1 : 0.6,
                                        display: 'flex', alignItems: 'center', gap: '10px'
                                    }}
                                >
                                    <span style={{ width: '26px', height: '26px', borderRadius: '50%', background: reviewStep === 2 ? '#16a34a' : '#cbd5e1', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 800 }}>
                                        2
                                    </span>
                                    <div>
                                        <div style={{ fontSize: '12px', fontWeight: 800, color: reviewStep === 2 ? '#166534' : '#475569' }}>Étape 2 : Déclinaisons &amp; Offres ({offersMap[createdOfficialProduct?.id || reviewProduct.id]?.length || reviewProduct.variants?.length || 0})</div>
                                        <div style={{ fontSize: '10px', color: '#64748b' }}>Modération des prix, stocks et conformité</div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ────────────────── ÉTAPE 1 : FICHE MÈRE / CATALOGUE ────────────────── */}
                        {reviewStep === 1 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                                {/* Product Summary */}
                                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px', display: 'flex', gap: '14px', alignItems: 'center' }}>
                                    {reviewProduct.featuredAsset?.preview && (
                                        <img src={reviewProduct.featuredAsset.preview} alt="" style={{ width: '60px', height: '60px', borderRadius: '10px', objectFit: 'cover', border: '1px solid #e2e8f0' }} />
                                    )}
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>{reviewProduct.name}</div>
                                        <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                                            Catégorie : <strong>{reviewProduct.collections?.[0]?.name || 'Non classé'}</strong> • <strong>{offersMap[reviewProduct.id]?.length || reviewProduct.variants?.length || 0}</strong> déclinaison(s) soumise(s)
                                        </div>
                                    </div>
                                </div>

                                {/* Navigation Tabs for 2 Actions (Rejection is handled in Step 2) */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px', background: '#f1f5f9', padding: '6px', borderRadius: '14px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setReviewDecision('approved_official')}
                                        style={{
                                            padding: '12px 14px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800, cursor: 'pointer',
                                            background: reviewDecision === 'approved_official' ? '#ffffff' : 'transparent',
                                            color: reviewDecision === 'approved_official' ? '#2563eb' : '#64748b',
                                            boxShadow: reviewDecision === 'approved_official' ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                            transition: 'all 0.2s',
                                        }}
                                    >
                                        🏛️ 1. Créer une Nouvelle Fiche Officielle
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setReviewDecision('approved_vendor');
                                            if (reviewProduct?.name && !regraftSearchTerm) {
                                                handleSearchTargetProducts(reviewProduct.name.split(' ').slice(0, 3).join(' '));
                                            }
                                        }}
                                        style={{
                                            padding: '12px 14px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800, cursor: 'pointer',
                                            background: reviewDecision === 'approved_vendor' ? '#ffffff' : 'transparent',
                                            color: reviewDecision === 'approved_vendor' ? '#0284c7' : '#64748b',
                                            boxShadow: reviewDecision === 'approved_vendor' ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                            transition: 'all 0.2s',
                                        }}
                                    >
                                        🔗 2. Relier à une Fiche Officielle Existante
                                    </button>
                                </div>

                                {/* MODE 1 : CREATE OFFICIAL MASTER PRODUCT (FULL FIELDS) */}
                                {reviewDecision === 'approved_official' && (
                                    <form onSubmit={handleSubmitStep1} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                                        
                                        {/* Section 1: Informations Générales & SEO */}
                                        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '18px', display: 'grid', gap: '14px' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <span>🏷️</span> Informations Générales &amp; Référencement
                                            </div>

                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                        Titre Officiel Ahizan *
                                                    </label>
                                                    <input
                                                        type="text"
                                                        required
                                                        value={officialTitle}
                                                        onChange={e => setOfficialTitle(e.target.value)}
                                                        placeholder="Ex: Écouteurs sans fil tour de cou TOCAR AZK-NY02"
                                                        style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                        Slug URL (Auto-généré)
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={officialSlug}
                                                        onChange={e => setOfficialSlug(e.target.value)}
                                                        style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', background: '#f8fafc' }}
                                                    />
                                                </div>
                                            </div>

                                            <div>
                                                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                    Courte Description d'accroche (SEO)
                                                </label>
                                                <input
                                                    type="text"
                                                    value={officialShortDescription}
                                                    onChange={e => setOfficialShortDescription(e.target.value)}
                                                    placeholder="Résumé en 1 phrase pour la recherche..."
                                                    style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                                />
                                            </div>

                                            <CategoryProposalBanner
                                                productId={reviewProduct?.id}
                                                collectionTree={reviewCollectionTree}
                                                currentSelectedIds={officialCollectionIds}
                                                onResolved={async (action, colId) => {
                                                    if (action === 'CREATE_AND_APPROVE' && colId) {
                                                        const refreshed = await refetchCmsTree().catch(() => null);
                                                        const freshTree = refreshed?.data?.cmsCollectionsTree || reviewCollectionTree;
                                                        setOfficialCollectionIds(expandIdsWithAncestors(freshTree, [colId]));
                                                    } else if (action === 'MAP_TO_EXISTING' && colId) {
                                                        setOfficialCollectionIds(expandIdsWithAncestors(reviewCollectionTree, [colId]));
                                                    }
                                                }}
                                            />

                                            <CategoryTreeSelector
                                                collectionTree={reviewCollectionTree}
                                                selectedIds={officialCollectionIds}
                                                onChangeSelectedIds={nextIds => setOfficialCollectionIds(nextIds)}
                                            />

                                            <div>
                                                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                    Description Détaillée Officielle
                                                </label>
                                                <textarea
                                                    rows={3}
                                                    placeholder="Description détaillée des caractéristiques du produit..."
                                                    value={officialDescription}
                                                    onChange={e => setOfficialDescription(e.target.value)}
                                                    style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                                />
                                            </div>
                                        </div>

                                        {/* Section 2: Identifiants & Codes Produits */}
                                        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '18px', display: 'grid', gap: '14px' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <span>🔢</span> Codes &amp; Identifiants Catalogue
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                        SKU Officiel Unique Ahizan
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={officialSku}
                                                        onChange={e => setOfficialSku(e.target.value)}
                                                        placeholder="Ex: AHZ-XCO-MTHDU3QB"
                                                        style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                                        Code-barres / EAN Fabricant (13 chiffres)
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={officialEan}
                                                        onChange={e => setOfficialEan(e.target.value)}
                                                        placeholder="Ex: 3760123456789"
                                                        style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        {/* Section 3: Variantes soumises par le vendeur (avec correction directe des options) */}
                                        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', display: 'grid', gap: '10px' }}>
                                            <div>
                                                <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a' }}>
                                                    Variantes soumises par le vendeur ({reviewProduct.variants?.length || 0})
                                                </div>
                                                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                                                    Vérifiez la photo de chaque variante et corrigez son option (ex: Couleur, Taille) directement si besoin.
                                                </div>
                                            </div>
                                            {(!reviewProduct.variants || reviewProduct.variants.length === 0) ? (
                                                <div style={{ fontSize: '12px', color: '#64748b' }}>Aucune variante soumise.</div>
                                            ) : (
                                                <div style={{ display: 'grid', gap: '8px' }}>
                                                    {reviewProduct.variants.map((v: any) => {
                                                        const varImg = v.featuredAsset?.preview || reviewProduct.featuredAsset?.preview;
                                                        const currentEdits = examinerVariantOptionEdits[String(v.id)] || {};
                                                        const activeGroups = appliedAiOptionGroups.length > 0
                                                            ? appliedAiOptionGroups
                                                            : (v.options || []).map((o: any) => ({ name: o.group?.name || 'Option', values: [o.name] }));

                                                        return (
                                                            <div
                                                                key={v.id}
                                                                style={{
                                                                    display: 'flex',
                                                                    alignItems: 'flex-start',
                                                                    gap: '12px',
                                                                    padding: '10px',
                                                                    borderRadius: '8px',
                                                                    border: '1px solid #e2e8f0',
                                                                    background: '#f8fafc',
                                                                    flexWrap: 'wrap',
                                                                }}
                                                            >
                                                                {varImg ? (
                                                                    <img
                                                                        src={varImg}
                                                                        alt={v.name || ''}
                                                                        style={{ width: '56px', height: '56px', borderRadius: '6px', objectFit: 'cover', border: '1px solid #cbd5e1', background: '#fff' }}
                                                                    />
                                                                ) : (
                                                                    <div style={{ width: '56px', height: '56px', borderRadius: '6px', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', color: '#64748b' }}>
                                                                        Pas d'image
                                                                    </div>
                                                                )}
                                                                <div style={{ flex: 1, minWidth: '220px' }}>
                                                                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{v.name || reviewProduct.name}</div>
                                                                    <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                                                                        Prix : <strong>{Math.round(v.price || 0).toLocaleString('fr-FR')} FCFA</strong> • Stock : <strong>{v.stockOnHand ?? 0}</strong>
                                                                        {v.sku ? ` • SKU : ${v.sku}` : ''}
                                                                    </div>
                                                                    {activeGroups.length > 0 && (
                                                                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                                                                            {activeGroups.map((grp: any) => {
                                                                                const existingGrp = globalOptionGroupsList.find(g => g.name.toLowerCase() === grp.name.toLowerCase());
                                                                                const choices = Array.from(new Set([
                                                                                    ...(grp.values || []),
                                                                                    ...(existingGrp?.options?.map(o => o.name) || []),
                                                                                ]));
                                                                                const currentVal = currentEdits[grp.name] ?? '';
                                                                                return (
                                                                                    <label key={grp.name} style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', background: '#ffffff', padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                                                                                        <span style={{ fontWeight: 700, color: '#334155' }}>{grp.name} :</span>
                                                                                        <select
                                                                                            value={choices.includes(currentVal) ? currentVal : '__custom__'}
                                                                                            onChange={e => {
                                                                                                const val = e.target.value;
                                                                                                if (val !== '__custom__') {
                                                                                                    setExaminerVariantOptionEdits(prev => ({
                                                                                                        ...prev,
                                                                                                        [String(v.id)]: { ...(prev[String(v.id)] || {}), [grp.name]: val },
                                                                                                    }));
                                                                                                }
                                                                                            }}
                                                                                            style={{ border: 'none', background: 'transparent', fontSize: '12px', fontWeight: 600, color: '#0f172a', cursor: 'pointer' }}
                                                                                        >
                                                                                            <option value="">-- Choisir --</option>
                                                                                            {choices.map((c: string) => (
                                                                                                <option key={c} value={c}>{c}</option>
                                                                                            ))}
                                                                                            {currentVal && !choices.includes(currentVal) && (
                                                                                                <option value="__custom__">{currentVal}</option>
                                                                                            )}
                                                                                        </select>
                                                                                    </label>
                                                                                );
                                                                            })}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>

                                        {/* Section 3b: Option Groups du catalogue officiel */}
                                        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', display: 'grid', gap: '12px' }}>
                                            <div>
                                                <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a' }}>
                                                    Option Groups du catalogue officiel
                                                </div>
                                                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                                                    Sélectionnez les groupes d'options existants sur la plateforme ou ajoutez-en un nouveau.
                                                </div>
                                            </div>

                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                                {globalOptionGroupsList.map(grp => {
                                                    const isSelected = appliedAiOptionGroups.some((g: any) => g.name.toLowerCase() === grp.name.toLowerCase());
                                                    return (
                                                        <button
                                                            key={grp.id}
                                                            type="button"
                                                            onClick={() => {
                                                                setAppliedAiOptionGroups(prev =>
                                                                    isSelected
                                                                        ? prev.filter((g: any) => g.name.toLowerCase() !== grp.name.toLowerCase())
                                                                        : [...prev, { name: grp.name, values: (grp.options || []).slice(0, 6).map(o => o.name) }]
                                                                );
                                                            }}
                                                            style={{
                                                                padding: '6px 12px',
                                                                borderRadius: '8px',
                                                                fontSize: '12px',
                                                                fontWeight: 600,
                                                                cursor: 'pointer',
                                                                border: isSelected ? '1px solid #16a34a' : '1px solid #cbd5e1',
                                                                background: isSelected ? '#f0fdf4' : '#f8fafc',
                                                                color: isSelected ? '#166534' : '#334155',
                                                            }}
                                                        >
                                                            {isSelected ? '✓ ' : '+ '}{grp.name}
                                                        </button>
                                                    );
                                                })}
                                            </div>

                                            {appliedAiOptionGroups.length > 0 && (
                                                <div style={{ display: 'grid', gap: '8px' }}>
                                                    {appliedAiOptionGroups.map((sg: any, idx: number) => {
                                                        const existing = globalOptionGroupsList.find(g => g.name.toLowerCase() === sg.name.toLowerCase());
                                                        const allVals = Array.from(new Set([...(existing?.options?.map(o => o.name) || []), ...(sg.values || [])]));
                                                        return (
                                                            <div key={idx} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', background: '#f8fafc' }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                                                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{sg.name}</strong>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setAppliedAiOptionGroups(prev => prev.filter((_, i) => i !== idx))}
                                                                        style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '12px', cursor: 'pointer', fontWeight: 700 }}
                                                                    >
                                                                        Retirer
                                                                    </button>
                                                                </div>
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                                                    {allVals.map(val => {
                                                                        const checked = (sg.values || []).includes(val);
                                                                        return (
                                                                            <button
                                                                                key={val}
                                                                                type="button"
                                                                                onClick={() => {
                                                                                    setAppliedAiOptionGroups(prev =>
                                                                                        prev.map((g, i) => i !== idx ? g : {
                                                                                            ...g,
                                                                                            values: checked ? g.values.filter((v: string) => v !== val) : [...g.values, val],
                                                                                        })
                                                                                    );
                                                                                }}
                                                                                style={{
                                                                                    padding: '4px 10px',
                                                                                    borderRadius: '6px',
                                                                                    fontSize: '12px',
                                                                                    cursor: 'pointer',
                                                                                    border: checked ? '1px solid #16a34a' : '1px solid #cbd5e1',
                                                                                    background: checked ? '#dcfce7' : '#ffffff',
                                                                                    color: checked ? '#166534' : '#475569',
                                                                                    fontWeight: checked ? 700 : 500,
                                                                                }}
                                                                            >
                                                                                {checked ? '✓ ' : ''}{val}
                                                                            </button>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid #e2e8f0', paddingTop: '10px' }}>
                                                <input
                                                    type="text"
                                                    placeholder="Nouveau groupe (ex: Pointure)"
                                                    value={examinerNewGroupName}
                                                    onChange={e => setExaminerNewGroupName(e.target.value)}
                                                    style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', minWidth: '170px' }}
                                                />
                                                <input
                                                    type="text"
                                                    placeholder="Valeurs séparées par virgule (ex: 40, 41, 42)"
                                                    value={examinerNewGroupValues}
                                                    onChange={e => setExaminerNewGroupValues(e.target.value)}
                                                    style={{ flex: 1, padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', minWidth: '200px' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const name = examinerNewGroupName.trim();
                                                        const values = examinerNewGroupValues.split(',').map(s => s.trim()).filter(Boolean);
                                                        if (!name || values.length === 0) return;
                                                        setAppliedAiOptionGroups(prev => [...prev.filter((g: any) => g.name.toLowerCase() !== name.toLowerCase()), { name, values }]);
                                                        setExaminerNewGroupName('');
                                                        setExaminerNewGroupValues('');
                                                    }}
                                                    style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f1f5f9', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    + Ajouter
                                                </button>
                                            </div>
                                        </div>
                                        {/* Section 4: Visuels & Packshots Officiels */}
                                        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '18px', display: 'grid', gap: '14px' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <div style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                    <span>🖼️</span> Visuels &amp; Packshots Officiels ({reviewAssets.length})
                                                </div>
                                                <label style={{
                                                    padding: '6px 12px',
                                                    borderRadius: '8px',
                                                    background: '#eff6ff',
                                                    color: '#2563eb',
                                                    fontSize: '11px',
                                                    fontWeight: 800,
                                                    cursor: 'pointer',
                                                    border: '1px solid #bfdbfe',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}>
                                                    <span>➕</span> Téléverser &amp; Rogner Photos
                                                    <input
                                                        type="file"
                                                        multiple
                                                        accept="image/*"
                                                        onChange={handleReviewAssetUpload}
                                                        style={{ display: 'none' }}
                                                    />
                                                </label>
                                            </div>

                                            {reviewAssets.length > 0 ? (
                                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '12px' }}>
                                                    {reviewAssets.map((asset, idx) => {
                                                        const isFeatured = (reviewFeaturedAssetId === asset.id) || (idx === 0 && !reviewFeaturedAssetId);
                                                        const imgSrc = asset.preview || asset.sourceUrl || asset.url;
                                                        return (
                                                            <div
                                                                key={asset.id || idx}
                                                                style={{
                                                                    border: isFeatured ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                                                    borderRadius: '12px',
                                                                    padding: '8px',
                                                                    background: '#ffffff',
                                                                    position: 'relative',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    alignItems: 'center',
                                                                    boxShadow: isFeatured ? '0 4px 10px rgba(37, 99, 235, 0.15)' : 'none'
                                                                }}
                                                            >
                                                                <div style={{ width: '100%', height: '100px', background: '#f8fafc', borderRadius: '8px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '6px' }}>
                                                                    <img src={imgSrc} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                                                                </div>

                                                                {isFeatured && (
                                                                    <span style={{ position: 'absolute', top: '4px', left: '4px', background: '#2563eb', color: '#ffffff', fontSize: '9px', fontWeight: 800, padding: '2px 5px', borderRadius: '4px' }}>
                                                                        Principale
                                                                    </span>
                                                                )}

                                                                <div style={{ display: 'flex', gap: '4px', width: '100%', justifyContent: 'center', marginTop: '4px' }}>
                                                                    {!isFeatured && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleSetReviewFeaturedAsset(asset.id)}
                                                                            title="Définir comme photo principale"
                                                                            style={{ padding: '3px 6px', fontSize: '10px', borderRadius: '6px', background: '#f1f5f9', border: '1px solid #cbd5e1', cursor: 'pointer', color: '#334155' }}
                                                                        >
                                                                            ⭐
                                                                        </button>
                                                                    )}
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            if (imgSrc) {
                                                                                fetch(imgSrc)
                                                                                    .then(r => r.blob())
                                                                                    .then(blob => {
                                                                                        const file = new File([blob], `reframe-${idx}.jpg`, { type: 'image/jpeg' });
                                                                                        setCropTargetContext('review');
                                                                                        setAdminCropState({
                                                                                            queue: [file],
                                                                                            currentIndex: 0,
                                                                                            currentSrc: imgSrc,
                                                                                            currentFile: file,
                                                                                        });
                                                                                    })
                                                                                    .catch(() => alert('Impossible de charger cette image pour le recadrage.'));
                                                                            }
                                                                        }}
                                                                        title="Recadrer / Centrer sur fond blanc"
                                                                        style={{ padding: '3px 6px', fontSize: '10px', borderRadius: '6px', background: '#f1f5f9', border: '1px solid #cbd5e1', cursor: 'pointer', color: '#334155' }}
                                                                    >
                                                                        ✂️ Rogner
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleRemoveReviewAsset(asset.id)}
                                                                        title="Supprimer cette photo"
                                                                        style={{ padding: '3px 6px', fontSize: '10px', borderRadius: '6px', background: '#fee2e2', border: '1px solid #fca5a5', cursor: 'pointer', color: '#b91c1c' }}
                                                                    >
                                                                        ✕
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            ) : (
                                                <div style={{ padding: '20px', textAlign: 'center', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', color: '#64748b', fontSize: '12px' }}>
                                                    Aucun visuel associé. Téléversez des photos ou utilisez l'assistant <strong>✨ Ahizan AI</strong> pour insérer des packshots HD officiels.
                                                </div>
                                            )}
                                        </div>

                                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', borderTop: '1px solid #e2e8f0', paddingTop: '16px', flexWrap: 'wrap' }}>
                                            <button
                                                type="button"
                                                disabled={isSubmittingReview}
                                                onClick={async () => {
                                                    if (!reviewProduct) return;
                                                    const reason = prompt('Motif du refus à notifier au vendeur :', reviewProduct.customFields?.rejectionReason || 'Fiche produit non conforme aux critères Ahizan.');
                                                    if (reason === null) return;
                                                    setIsSubmittingReview(true);
                                                    try {
                                                        await fetchGraphQL(ADMIN_REVIEW_PRODUCT, {
                                                            id: reviewProduct.id,
                                                            status: 'rejected',
                                                            rejectionReason: reason.trim() || 'Non conforme',
                                                            convertToOfficialCatalog: false,
                                                        });
                                                        queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                                                        setReviewProduct(null);
                                                        alert(`Produit #${reviewProduct.id} rejeté. Le vendeur a été notifié.`);
                                                    } catch (err: any) {
                                                        alert('Erreur lors du rejet : ' + err.message);
                                                    } finally {
                                                        setIsSubmittingReview(false);
                                                    }
                                                }}
                                                style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #fecaca', background: '#fee2e2', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#991b1b' }}
                                            >
                                                🚫 Rejeter le produit
                                            </button>
                                            <div style={{ display: 'flex', gap: '10px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => setReviewProduct(null)}
                                                    style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                                >
                                                    Annuler
                                                </button>
                                                <button
                                                    type="submit"
                                                    disabled={isSubmittingReview || !officialTitle.trim()}
                                                    style={{
                                                        padding: '12px 26px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800, cursor: 'pointer',
                                                        background: '#2563eb', color: '#ffffff', boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
                                                    }}
                                                >
                                                    {isSubmittingReview ? 'Enregistrement...' : (
                                                        (!reviewProduct?.customFields?.vendor || reviewProduct?.customFields?.approvalStatus === 'approved')
                                                            ? 'Mettre à jour la Fiche & Passer aux Déclinaisons ➔'
                                                            : 'Valider la Fiche & Passer aux Déclinaisons ➔'
                                                    )}
                                                </button>
                                            </div>
                                        </div>
                                    </form>
                                )}

                                {/* MODE 2 : BIND TO EXISTING OFFICIAL PRODUCT */}
                                {reviewDecision === 'approved_vendor' && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                        <div style={{ fontSize: '12px', color: '#475569', lineHeight: '1.5' }}>
                                            Sélectionnez la <strong>Fiche Officielle existante</strong> sur laquelle greffer cette déclinaison :
                                        </div>
                                        <input
                                            type="text"
                                            placeholder="Rechercher une fiche officielle (ex: Écouteurs, Samsung, Câble...)"
                                            value={regraftSearchTerm}
                                            onChange={e => handleSearchTargetProducts(e.target.value)}
                                            style={{ width: '100%', padding: '12px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                        />
                                        {isLoadingRegraftSearch ? (
                                            <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>Recherche en cours...</div>
                                        ) : (
                                            <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'grid', gap: '8px', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '10px', background: '#f8fafc' }}>
                                                {regraftSearchResults.length === 0 ? (
                                                    <div style={{ padding: '16px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
                                                        Aucune fiche officielle correspondante trouvée. Utilisez l'onglet <strong>"1. Créer une Nouvelle Fiche Officielle"</strong> si le produit n'existe pas encore.
                                                    </div>
                                                ) : (
                                                    regraftSearchResults.map((prod: any) => {
                                                        const isSelected = selectedTargetProduct?.id === prod.id;
                                                        const isSameAsReviewProd = String(prod.id) === String(reviewProduct?.id);
                                                        return (
                                                            <div
                                                                key={prod.id}
                                                                onClick={() => { setSelectedTargetProduct(prod); setSelectedTargetVariantId(null); }}
                                                                style={{
                                                                    padding: '10px 14px', borderRadius: '10px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                                                    background: isSelected ? '#eff6ff' : '#ffffff',
                                                                    border: isSelected ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                                                }}
                                                            >
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                    {prod.featuredAsset?.preview && (
                                                                        <img src={prod.featuredAsset.preview} alt="" style={{ width: '36px', height: '36px', borderRadius: '6px', objectFit: 'cover' }} />
                                                                    )}
                                                                    <div>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                            <strong style={{ fontSize: '13px', color: '#0f172a' }}>{prod.name}</strong>
                                                                            {isSameAsReviewProd && (
                                                                                <span style={{ fontSize: '10px', background: '#dbeafe', color: '#1d4ed8', fontWeight: 800, padding: '1px 6px', borderRadius: '6px' }}>
                                                                                    Fiche Actuelle
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                                            {prod.collections?.[0]?.name || 'Catalogue'} • {prod.variants?.length || 0} offre(s) déjà liée(s)
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                {isSelected && <span style={{ fontSize: '16px', color: '#2563eb', fontWeight: 900 }}>✓</span>}
                                                            </div>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        )}

                                        {/* Target Variant Selection in Step 1 */}
                                        {selectedTargetProduct && selectedTargetProduct.id !== reviewProduct?.id && (
                                            <div style={{ padding: '14px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '12px', display: 'grid', gap: '12px' }}>
                                                {/* Aperçu visuel clair du produit cible */}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                                                    {selectedTargetProduct.featuredAsset?.preview ? (
                                                        <img
                                                            src={selectedTargetProduct.featuredAsset.preview}
                                                            alt={selectedTargetProduct.name}
                                                            style={{ width: '64px', height: '64px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #cbd5e1', background: '#fff' }}
                                                        />
                                                    ) : (
                                                        <div style={{ width: '64px', height: '64px', borderRadius: '8px', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#64748b' }}>
                                                            Pas d'image
                                                        </div>
                                                    )}
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ fontSize: '11px', fontWeight: 800, color: '#0284c7', textTransform: 'uppercase' }}>
                                                            Fiche officielle sélectionnée (#{selectedTargetProduct.id})
                                                        </div>
                                                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                                                            {selectedTargetProduct.name}
                                                        </div>
                                                        <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                                                            {(selectedTargetProduct.collections || []).filter((c: any) => c.name !== '__root_collection__').map((c: any) => c.name).join(', ') || 'Catalogue officiel'} • {selectedTargetProduct.variants?.length || 0} variante(s)
                                                        </div>
                                                    </div>
                                                </div>

                                                <div style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b' }}>
                                                    Mode d'assignation sous "{selectedTargetProduct.name}" :
                                                </div>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', background: !selectedTargetVariantId ? '#eff6ff' : '#ffffff', border: !selectedTargetVariantId ? '2px solid #2563eb' : '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', marginBottom: '6px' }}>
                                                    <input
                                                        type="radio"
                                                        name="step1RegraftTargetMode"
                                                        checked={!selectedTargetVariantId}
                                                        onChange={() => setSelectedTargetVariantId(null)}
                                                    />
                                                    <div>
                                                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                                                            Transférer comme nouvelle déclinaison sous "{selectedTargetProduct.name}"
                                                        </div>
                                                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                            Conserve cette variante comme choix distinct dans la fiche produit.
                                                        </div>
                                                    </div>
                                                </label>

                                                {selectedTargetProduct.variants && selectedTargetProduct.variants.length > 0 && (
                                                    <div style={{ marginTop: '8px' }}>
                                                        <div style={{ fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '4px' }}>
                                                            Ou fusionner directement avec une variante existante (Anti-doublon) :
                                                        </div>
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '140px', overflowY: 'auto' }}>
                                                            {selectedTargetProduct.variants.map((v: any) => {
                                                                const isThisVar = selectedTargetVariantId === v.id;
                                                                return (
                                                                    <label
                                                                        key={v.id}
                                                                        style={{
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            justifyContent: 'space-between',
                                                                            padding: '6px 10px',
                                                                            background: isThisVar ? '#f0fdf4' : '#ffffff',
                                                                            border: isThisVar ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer'
                                                                        }}
                                                                    >
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                            <input
                                                                                type="radio"
                                                                                name="step1RegraftTargetMode"
                                                                                checked={isThisVar}
                                                                                onChange={() => setSelectedTargetVariantId(v.id)}
                                                                            />
                                                                            <span style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>{v.name}</span>
                                                                        </div>
                                                                        {isThisVar && (
                                                                            <span style={{ fontSize: '10px', fontWeight: 800, color: '#16a34a', background: '#dcfce7', padding: '1px 6px', borderRadius: '4px' }}>
                                                                                ✓ Fusion Ciblée
                                                                            </span>
                                                                        )}
                                                                    </label>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                                            <button
                                                type="button"
                                                onClick={() => setReviewProduct(null)}
                                                style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                                            >
                                                Annuler
                                            </button>
                                            {selectedTargetProduct?.id === reviewProduct?.id ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleProceedToStep2WithoutMutating(selectedTargetProduct)}
                                                    style={{
                                                        padding: '12px 26px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800,
                                                        cursor: 'pointer',
                                                        background: '#16a34a',
                                                        color: '#ffffff',
                                                        boxShadow: '0 4px 12px rgba(22,163,74,0.25)',
                                                    }}
                                                >
                                                    Passer directement aux Déclinaisons ➔
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={!selectedTargetProduct || isSubmittingReview}
                                                    onClick={() => handleReviewAndReassign(selectedTargetProduct)}
                                                    style={{
                                                        padding: '12px 26px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800,
                                                        cursor: selectedTargetProduct ? 'pointer' : 'not-allowed',
                                                        background: selectedTargetProduct ? (selectedTargetVariantId ? '#16a34a' : '#0284c7') : '#94a3b8',
                                                        color: '#ffffff',
                                                        boxShadow: selectedTargetProduct ? '0 4px 12px rgba(2,132,199,0.25)' : 'none',
                                                    }}
                                                >
                                                    {isSubmittingReview ? 'Raccordement...' : (selectedTargetVariantId ? '🔗 Fusionner l\'Offre & Continuer ➔' : 'Raccorder & Passer aux Déclinaisons ➔')}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* ────────────────── ÉTAPE 2 : MODÉRATION DES DÉCLINAISONS & OFFRES ────────────────── */}
                        {reviewStep === 2 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                {/* Header / Summary of Official Target Product */}
                                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '14px', padding: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div>
                                        <div style={{ fontSize: '11px', fontWeight: 800, color: '#166534', textTransform: 'uppercase' }}>Fiche Officielle Validée</div>
                                        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                                            {createdOfficialProduct?.name || officialTitle || reviewProduct.name}
                                        </div>
                                    </div>
                                    <span style={{ background: '#dcfce7', color: '#166534', padding: '4px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800 }}>
                                        ✓ Étape 1 complétée
                                    </span>
                                </div>

                                {/* Rapid Actions Bar */}
                                {(() => {
                                    const currentOffers = offersMap[createdOfficialProduct?.id || reviewProduct.id] || [];
                                    return (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '10px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '10px' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#334155' }}>
                                                Déclinaisons soumises ({currentOffers.length || reviewProduct.variants?.length || 0}) :
                                            </div>
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    disabled={isSubmittingReview}
                                                    onClick={() => handleApproveAllOffers(currentOffers.length > 0 ? currentOffers : (reviewProduct.variants || []))}
                                                    style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#ffffff', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                >
                                                    ✅ Tout Approuver ({currentOffers.length || reviewProduct.variants?.length || 0})
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isSubmittingReview}
                                                    onClick={() => {
                                                        const reason = prompt('Indiquez le motif de rejet global des déclinaisons :');
                                                        if (reason) handleRejectAllOffers(currentOffers.length > 0 ? currentOffers : (reviewProduct.variants || []), reason);
                                                    }}
                                                    style={{ padding: '6px 14px', borderRadius: '8px', border: '1px solid #fca5a5', background: '#fee2e2', color: '#991b1b', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                >
                                                    ❌ Tout Rejeter avec motif
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* List of Declinations with Details & Moderation buttons */}
                                <div style={{ display: 'grid', gap: '10px', maxHeight: '340px', overflowY: 'auto' }}>
                                    {((offersMap[createdOfficialProduct?.id || reviewProduct.id] && offersMap[createdOfficialProduct?.id || reviewProduct.id].length > 0) ? offersMap[createdOfficialProduct?.id || reviewProduct.id] : (reviewProduct.variants || [])).map((item: any, idx: number) => {
                                        const offerId = item.id || item.productVariant?.id;
                                        const isApproved = item.status === 'approved' || item.customFields?.offerStatus === 'APPROVED';
                                        const isRejected = item.status === 'rejected' || item.customFields?.offerStatus === 'REJECTED';

                                        return (
                                            <div
                                                key={item.id || idx}
                                                style={{
                                                    background: '#ffffff',
                                                    border: isApproved ? '1px solid #bbf7d0' : (isRejected ? '1px solid #fecaca' : '1px solid #e2e8f0'),
                                                    borderRadius: '12px', padding: '12px 16px',
                                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px'
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: '240px' }}>
                                                    {(() => {
                                                        const declImg = item.featuredAsset?.preview || item.productVariant?.featuredAsset?.preview || item.product?.featuredAsset?.preview;
                                                        const hasCustomVendorPhoto = !!item.featuredAsset?.preview;
                                                        return declImg ? (
                                                            <div style={{ position: 'relative', flexShrink: 0 }}>
                                                                <a href={declImg} target="_blank" rel="noopener noreferrer" title="Cliquer pour voir l'image en grand">
                                                                    <img 
                                                                        src={declImg} 
                                                                        alt="" 
                                                                        style={{ width: '42px', height: '42px', borderRadius: '8px', objectFit: 'cover', border: hasCustomVendorPhoto ? '2px solid #10b981' : '1px solid #cbd5e1', background: '#f8fafc' }} 
                                                                    />
                                                                </a>
                                                                {hasCustomVendorPhoto && (
                                                                    <span style={{ position: 'absolute', bottom: '-4px', right: '-4px', background: '#059669', color: '#ffffff', fontSize: '8px', fontWeight: 800, padding: '1px 3px', borderRadius: '3px', lineHeight: 1 }} title="Photo personnalisée vendeur">
                                                                        📸
                                                                    </span>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <div style={{ width: '42px', height: '42px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 700, color: '#94a3b8', border: '1px dashed #cbd5e1', flexShrink: 0 }}>
                                                                #{idx + 1}
                                                            </div>
                                                        );
                                                    })()}
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                            <strong style={{ fontSize: '13px', color: '#0f172a' }}>
                                                                {item.name || item.productVariant?.name || `Déclinaison #${idx + 1}`}
                                                            </strong>
                                                            <code style={{ fontSize: '10px', color: '#0284c7', background: '#f0f9ff', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                                                                {item.sku || item.productVariant?.sku || 'SKU N/A'}
                                                            </code>
                                                            {item.featuredAsset?.preview && (
                                                                <span style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '9px', fontWeight: 800, padding: '1px 5px', borderRadius: '4px' }}>
                                                                    Photo Vendeur
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                                                            <span>Vendeur : <strong>{item.vendor?.name || reviewProduct.customFields?.vendor?.name || 'Vendeur'}</strong></span>
                                                            <span>Stock : <strong style={{ color: (item.stock || item.stockOnHand || 0) > 0 ? '#16a34a' : '#dc2626' }}>{item.stock ?? item.stockOnHand ?? 1} unités</strong></span>
                                                            <span>Expédition : <strong>{item.deliveryTimeValue ? `${item.deliveryTimeValue} ${item.deliveryTimeUnit || 'jours'}` : '24-48h'}</strong></span>
                                                        </div>
                                                        {item.rejectionReason && (
                                                            <div style={{ fontSize: '10px', color: '#991b1b', background: '#fef2f2', padding: '3px 8px', borderRadius: '4px', marginTop: '4px' }}>
                                                                ⚠️ Motif : {item.rejectionReason}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <div style={{ textAlign: 'right' }}>
                                                        <div style={{ fontSize: '15px', fontWeight: 900, color: '#16a34a' }}>
                                                            {formatPrice(item.price)}
                                                        </div>
                                                        <div style={{ marginTop: '2px' }}>
                                                            {isApproved ? (
                                                                <span style={{ background: '#dcfce7', color: '#166534', padding: '2px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: 800 }}>✓ Approuvée</span>
                                                            ) : isRejected ? (
                                                                <span style={{ background: '#fee2e2', color: '#991b1b', padding: '2px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: 800 }}>✕ Rejetée</span>
                                                            ) : (
                                                                <span style={{ background: '#fef3c7', color: '#92400e', padding: '2px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: 800 }}>⏳ En attente</span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div style={{ display: 'flex', gap: '6px' }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedDeclinationForDetails({ ...item, vendor: item.vendor || reviewProduct.customFields?.vendor, product: createdOfficialProduct || reviewProduct })}
                                                            style={{ padding: '6px 10px', borderRadius: '8px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                            title="Voir tous les détails de cette déclinaison"
                                                        >
                                                            👁️ Détails
                                                        </button>
                                                        {!isApproved ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleReviewOffer(offerId, createdOfficialProduct?.id || reviewProduct.id, 'approved')}
                                                                style={{ padding: '6px 12px', borderRadius: '8px', background: '#16a34a', color: '#ffffff', border: 'none', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                title="Valider cette déclinaison"
                                                            >
                                                                ✓ Valider
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleReviewOffer(offerId, createdOfficialProduct?.id || reviewProduct.id, 'disabled')}
                                                                style={{ padding: '6px 10px', borderRadius: '8px', background: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                title="Mettre en pause"
                                                            >
                                                                ⏸️
                                                            </button>
                                                        )}
                                                        {!isRejected && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const reason = prompt('Motif du refus de cette déclinaison :');
                                                                    if (reason) handleReviewOffer(offerId, createdOfficialProduct?.id || reviewProduct.id, 'rejected', reason);
                                                                }}
                                                                style={{ padding: '6px 10px', borderRadius: '8px', background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                                                                title="Rejeter avec motif"
                                                            >
                                                                ✕ Rejeter
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Step 2 Bottom Navigation */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setReviewStep(1)}
                                        style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                    >
                                        ⬅️ Revenir à la Fiche Mère
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setReviewProduct(null);
                                            queryClient.invalidateQueries({ queryKey: ['marketplaceProducts'] });
                                            alert('Modération terminée et catalogue mis à jour avec succès !');
                                        }}
                                        style={{ padding: '10px 24px', borderRadius: '10px', border: 'none', background: '#059669', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: 'pointer' }}
                                    >
                                        💾 Terminer la Modération &amp; Fermer
                                    </button>
                                </div>
                            </div>
                        )}

                    </div>
                </div>
            )}

            {/* ── 7. MODAL: EDIT AHIZAN OFFICIAL PRODUCT INFO ── */}
            {editingProduct && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
                    <div style={{ background: '#ffffff', borderRadius: '20px', maxWidth: '750px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '28px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                        
                        {/* Modal Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #e2e8f0', paddingBottom: '16px', marginBottom: '20px' }}>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                                    <span style={{ background: '#eff6ff', color: '#2563eb', fontSize: '11px', fontWeight: 800, padding: '3px 8px', borderRadius: '6px', textTransform: 'uppercase' }}>
                                        Catalogue Central Ahizan
                                    </span>
                                    <span style={{ fontSize: '12px', color: '#94a3b8', fontFamily: 'monospace' }}>
                                        ID: {editingProduct.id}
                                    </span>
                                </div>
                                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
                                    Édition Fiche Produit Ahizan
                                </h3>
                                <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                                    Cette fiche constitue la référence officielle partagée par tous les vendeurs affiliés.
                                </p>
                            </div>
                            <button onClick={() => setEditingProduct(null)} style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '32px', height: '32px', cursor: 'pointer', fontSize: '14px', fontWeight: 700, color: '#64748b' }}>✕</button>
                        </div>

                        {/* Notice for Price / Stock */}
                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px 16px', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <span style={{ fontSize: '20px' }}>💡</span>
                            <p style={{ margin: 0, fontSize: '12px', color: '#475569', lineHeight: '1.4' }}>
                                <strong>Règle d'architecture :</strong> Les prix, stocks et remises ne sont pas fixés sur la fiche générale, mais sont librement définis par chaque vendeur dans ses <strong>offres greffées</strong>.
                            </p>
                        </div>

                        <form onSubmit={handleSaveProductEdit} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                            
                            {/* Visuals Management with Upload & Primary Star */}
                            <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                    <div>
                                        <label style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#0f172a', display: 'block' }}>
                                            📸 Photos Officielles du Produit ({editAssets.length})
                                        </label>
                                        <span style={{ fontSize: '11px', color: '#64748b' }}>
                                            Sélectionnez l'image principale (⭐) et ajoutez de nouveaux visuels pour la fiche.
                                        </span>
                                    </div>
                                    <label style={{
                                        padding: '7px 14px',
                                        borderRadius: '8px',
                                        background: isUploadingAssets ? '#94a3b8' : '#2563eb',
                                        color: '#ffffff',
                                        fontSize: '11px',
                                        fontWeight: 800,
                                        cursor: isUploadingAssets ? 'not-allowed' : 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                    }}>
                                        <span>{isUploadingAssets ? '⏳ Téléversement...' : '➕ Ajouter des photos'}</span>
                                        <input
                                            type="file"
                                            multiple
                                            accept="image/*"
                                            disabled={isUploadingAssets}
                                            onChange={handleAssetUpload}
                                            style={{ display: 'none' }}
                                        />
                                    </label>
                                </div>

                                {editAssets.length === 0 ? (
                                    <div style={{ padding: '24px', background: '#ffffff', border: '2px dashed #cbd5e1', borderRadius: '10px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                                        Aucune photo attachée à ce produit. Cliquez sur "Ajouter des photos" ci-dessus.
                                    </div>
                                ) : (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '12px', marginTop: '10px' }}>
                                        {editAssets.map((asset, index) => {
                                            const isFeatured = editFeaturedAssetId === asset.id || (!editFeaturedAssetId && index === 0);
                                            return (
                                                <div
                                                    key={asset.id || index}
                                                    style={{
                                                        position: 'relative',
                                                        borderRadius: '10px',
                                                        overflow: 'hidden',
                                                        border: isFeatured ? '2px solid #2563eb' : '1px solid #cbd5e1',
                                                        background: '#ffffff',
                                                        boxShadow: isFeatured ? '0 0 0 2px rgba(37,99,235,0.2)' : 'none',
                                                    }}
                                                >
                                                    <img
                                                        src={asset.preview}
                                                        alt=""
                                                        style={{ width: '100%', height: '100px', objectFit: 'cover', display: 'block' }}
                                                    />

                                                    {/* Primary Star / Featured Badge */}
                                                    <div style={{ position: 'absolute', top: '4px', left: '4px' }}>
                                                        {isFeatured ? (
                                                            <span style={{ background: '#2563eb', color: '#ffffff', fontSize: '9px', fontWeight: 800, padding: '2px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                                ⭐ Principale
                                                            </span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleSetFeaturedAsset(asset.id)}
                                                                style={{ background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(2px)', color: '#ffffff', border: 'none', borderRadius: '4px', padding: '2px 5px', fontSize: '10px', cursor: 'pointer' }}
                                                                title="Définir comme photo principale"
                                                            >
                                                                ☆ Choisir
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Delete Asset Button */}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveAsset(asset.id)}
                                                        style={{
                                                            position: 'absolute',
                                                            top: '4px',
                                                            right: '4px',
                                                            background: 'rgba(220,38,38,0.85)',
                                                            color: '#ffffff',
                                                            border: 'none',
                                                            borderRadius: '50%',
                                                            width: '20px',
                                                            height: '20px',
                                                            fontSize: '11px',
                                                            fontWeight: 800,
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                        }}
                                                        title="Retirer cette photo"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {/* Nom du Produit */}
                            <div>
                                <label style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                    Nom officiel du produit * :
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={editFormData.name}
                                    onChange={e => setEditFormData({ ...editFormData, name: e.target.value })}
                                    style={{ width: '100%', padding: '10px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: 700 }}
                                />
                            </div>

                            {/* Slug URL */}
                            <div>
                                <label style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                    Slug URL :
                                </label>
                                <input
                                    type="text"
                                    value={editFormData.slug}
                                    onChange={e => setEditFormData({ ...editFormData, slug: e.target.value })}
                                    style={{ width: '100%', padding: '10px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                />
                            </div>

                            {/* Catégories / Collections (Arbre structuré avec coche automatique des parents) */}
                            <CategoryTreeSelector
                                collectionTree={reviewCollectionTree}
                                selectedIds={editFormData.collectionIds}
                                onChangeSelectedIds={nextIds => setEditFormData({ ...editFormData, collectionIds: nextIds })}
                            />

                            {/* Option Groups Summary & Quick Governance */}
                            {editingProduct.optionGroups && editingProduct.optionGroups.length > 0 && (
                                <div>
                                    <label style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                        Groupes d&apos;options du produit (transformer en officiel ou garder local) :
                                    </label>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        {editingProduct.optionGroups.map((og) => (
                                            <div key={og.id} style={{ padding: '10px 12px', borderRadius: '8px', background: '#f1f5f9', border: '1px solid #e2e8f0', fontSize: '12px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                                <div>
                                                    <strong style={{ color: '#0f172a' }}>{og.name} :</strong>{' '}
                                                    <span style={{ color: '#64748b' }}>
                                                        {(og.options || []).map(o => o.name).join(', ') || 'Aucune option'}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px' }}>
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            const corrected = window.prompt('Nom officiel pour la plateforme :', og.name);
                                                            if (corrected === null) return;
                                                            try {
                                                                await fetchGraphQL(
                                                                    `mutation($id: ID!, $correctedName: String, $collectionIds: [ID!]) { adminPromoteOptionToGlobal(entityType: "GROUP", id: $id, correctedName: $correctedName, collectionIds: $collectionIds) }`,
                                                                    { id: og.id, correctedName: corrected, collectionIds: editFormData.collectionIds || [] }
                                                                );
                                                                alert(`🌟 "${corrected || og.name}" est maintenant Officiel Global !`);
                                                            } catch (err: any) {
                                                                alert(`Erreur : ${err?.message || 'inconnue'}`);
                                                            }
                                                        }}
                                                        style={{ background: '#166534', color: '#ffffff', border: 'none', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                    >
                                                        ★ Promouvoir Officiel
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            try {
                                                                await fetchGraphQL(
                                                                    `mutation($id: ID!) { adminApproveOptionLocal(entityType: "GROUP", id: $id, scope: "PRODUCT") }`,
                                                                    { id: og.id }
                                                                );
                                                                alert(`✓ "${og.name}" conservé en local sur ce produit.`);
                                                            } catch (err: any) {
                                                                alert(`Erreur : ${err?.message || 'inconnue'}`);
                                                            }
                                                        }}
                                                        style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                    >
                                                        ✓ Garder local
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Description Courte */}
                            <div>
                                <label style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                    Description Courte (Accroche) :
                                </label>
                                <textarea
                                    rows={2}
                                    value={editFormData.shortDescription}
                                    onChange={e => setEditFormData({ ...editFormData, shortDescription: e.target.value })}
                                    style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                                />
                            </div>

                            {/* Description Détaillée */}
                            <div>
                                <label style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                    Description Détaillée &amp; Fiche Technique :
                                </label>
                                <textarea
                                    rows={4}
                                    value={editFormData.description}
                                    onChange={e => setEditFormData({ ...editFormData, description: e.target.value })}
                                    style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                                />
                            </div>

                            {/* Switch En ligne */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#f8fafc', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                                <input
                                    type="checkbox"
                                    id="prod-enabled"
                                    checked={editFormData.enabled}
                                    onChange={e => setEditFormData({ ...editFormData, enabled: e.target.checked })}
                                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                                />
                                <div>
                                    <label htmlFor="prod-enabled" style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a', cursor: 'pointer', display: 'block' }}>
                                        Produit Actif / En ligne sur la Marketplace Ahizan
                                    </label>
                                    <span style={{ fontSize: '11px', color: '#64748b' }}>
                                        Si désactivé, le produit et toutes ses offres affiliées ne seront plus visibles aux acheteurs.
                                    </span>
                                </div>
                            </div>

                            {/* Form Actions */}
                            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', borderTop: '1px solid #e2e8f0', paddingTop: '16px', marginTop: '4px' }}>
                                <button
                                    type="button"
                                    onClick={() => setEditingProduct(null)}
                                    style={{ padding: '10px 18px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                >
                                    Annuler
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingProduct}
                                    style={{
                                        padding: '10px 22px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 800, cursor: 'pointer',
                                        background: '#2563eb', color: '#ffffff',
                                    }}
                                >
                                    {isSavingProduct ? 'Enregistrement...' : 'Enregistrer la fiche Ahizan'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ── 8. MODAL: REGRAFT VARIANT TO ANOTHER PRODUCT ("Greffer à un autre produit") ── */}
            {regraftModalData && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: '20px' }}>
                    <div style={{ background: '#ffffff', borderRadius: '20px', maxWidth: '720px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                        
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '14px', marginBottom: '16px' }}>
                            <div>
                                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span>🔗</span> Greffer la Déclinaison à un Produit Officiel
                                </h3>
                                <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                                    Déplacez cette déclinaison (et toutes ses offres marchandes) sous une fiche officielle existante ou créez une nouvelle fiche dédiée.
                                </p>
                            </div>
                            <button onClick={() => setRegraftModalData(null)} style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '32px', height: '32px', cursor: 'pointer', fontSize: '14px', fontWeight: 700 }}>✕</button>
                        </div>

                        {/* Current Source Info */}
                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', marginBottom: '16px' }}>
                            <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#64748b', marginBottom: '6px' }}>
                                📦 Déclinaison source à déplacer :
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div>
                                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                                        {regraftModalData.variant?.name || regraftModalData.offer?.productVariant?.name || regraftModalData.currentProduct.name}
                                    </div>
                                    <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                        Produit actuel : <strong>{regraftModalData.currentProduct.name}</strong> • SKU : <span style={{ fontFamily: 'monospace' }}>{regraftModalData.variant?.sku || regraftModalData.offer?.sku || 'N/A'}</span>
                                    </div>
                                </div>
                                {regraftModalData.offer?.vendor && (
                                    <span style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700 }}>
                                        Offre de : {regraftModalData.offer.vendor.name}
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Navigation Tabs between Linking vs Creating */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '18px', background: '#f1f5f9', padding: '6px', borderRadius: '12px' }}>
                            <button
                                type="button"
                                onClick={() => setRegraftTab('existing')}
                                style={{
                                    padding: '10px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 800, cursor: 'pointer',
                                    background: regraftTab === 'existing' ? '#ffffff' : 'transparent',
                                    color: regraftTab === 'existing' ? '#2563eb' : '#64748b',
                                    boxShadow: regraftTab === 'existing' ? '0 2px 4px rgba(0,0,0,0.06)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                            >
                                🔗 1. Relier à un Produit Existant
                            </button>
                            <button
                                type="button"
                                onClick={() => setRegraftTab('new_official')}
                                style={{
                                    padding: '10px', borderRadius: '8px', border: 'none', fontSize: '12px', fontWeight: 800, cursor: 'pointer',
                                    background: regraftTab === 'new_official' ? '#ffffff' : 'transparent',
                                    color: regraftTab === 'new_official' ? '#059669' : '#64748b',
                                    boxShadow: regraftTab === 'new_official' ? '0 2px 4px rgba(0,0,0,0.06)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                            >
                                🏛️ 2. Créer une Nouvelle Fiche Officielle
                            </button>
                        </div>

                        {/* TAB 1: RELIER À UN PRODUIT EXISTANT */}
                        {regraftTab === 'existing' && (
                            <div>
                                {/* Search Target Product */}
                                <div style={{ marginBottom: '16px' }}>
                                    <label style={{ fontSize: '12px', fontWeight: 800, textTransform: 'uppercase', color: '#334155', display: 'block', marginBottom: '6px' }}>
                                        Rechercher le Nouveau Produit Cible Ahizan :
                                    </label>
                                    <input
                                        type="text"
                                        value={regraftSearchTerm}
                                        onChange={(e) => handleSearchTargetProducts(e.target.value)}
                                        placeholder="Ex: Tapez le nom du produit cible (Samsung Galaxy S24, iPhone 15...)"
                                        style={{ width: '100%', padding: '10px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                    />
                                </div>

                                {/* Target Product Search Results */}
                                <div style={{ maxHeight: '250px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '8px', marginBottom: '16px', background: '#fafafa' }}>
                                    {isLoadingRegraftSearch ? (
                                        <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                                            Recherche des fiches officielles Ahizan...
                                        </div>
                                    ) : regraftSearchResults.length === 0 ? (
                                        <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                                            Aucun autre produit officiel trouvé.
                                        </div>
                                    ) : (
                                        <div style={{ display: 'grid', gap: '6px' }}>
                                            {regraftSearchResults.map((prod) => {
                                                const isSelected = selectedTargetProduct?.id === prod.id;
                                                return (
                                                    <div
                                                        key={prod.id}
                                                        onClick={() => {
                                                            setSelectedTargetProduct(prod);
                                                            setSelectedTargetVariantId(null);
                                                        }}
                                                        style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            padding: '10px 12px',
                                                            borderRadius: '8px',
                                                            cursor: 'pointer',
                                                            background: isSelected ? '#eff6ff' : '#ffffff',
                                                            border: isSelected ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                                            transition: 'all 0.15s ease',
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                            {prod.featuredAsset?.preview ? (
                                                                <img src={prod.featuredAsset.preview} alt="" style={{ width: '36px', height: '36px', borderRadius: '6px', objectFit: 'cover' }} />
                                                            ) : (
                                                                <div style={{ width: '36px', height: '36px', borderRadius: '6px', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px' }}>📦</div>
                                                            )}
                                                            <div>
                                                                <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{prod.name}</div>
                                                                <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                                    ID: {prod.id} • {prod.variants?.length || 0} déclinaison(s) existante(s)
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <div>
                                                            {isSelected ? (
                                                                <span style={{ background: '#2563eb', color: '#ffffff', fontSize: '11px', fontWeight: 800, padding: '3px 8px', borderRadius: '6px' }}>
                                                                    ✓ Sélectionné
                                                                </span>
                                                            ) : (
                                                                <span style={{ fontSize: '11px', color: '#64748b' }}>Choisir ➔</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Target Variant Selection (Merge vs New) */}
                                {selectedTargetProduct && (
                                    <div style={{ marginTop: '16px', padding: '16px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '12px', marginBottom: '16px' }}>
                                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <span>🎯</span> Mode d'assignation de l'offre vendeur :
                                        </div>
                                        
                                        {/* Option A: Create / keep as distinct variant */}
                                        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '10px 12px', background: !selectedTargetVariantId ? '#eff6ff' : '#ffffff', border: !selectedTargetVariantId ? '2px solid #2563eb' : '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', marginBottom: '8px' }}>
                                            <input
                                                type="radio"
                                                name="regraftTargetMode"
                                                checked={!selectedTargetVariantId}
                                                onChange={() => setSelectedTargetVariantId(null)}
                                                style={{ marginTop: '3px' }}
                                            />
                                            <div>
                                                <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                                                    Transférer comme nouvelle déclinaison sous "{selectedTargetProduct.name}"
                                                </div>
                                                <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                    La variante actuelle sera rattachée sous ce produit sans fusionner avec les variantes existantes.
                                                </div>
                                            </div>
                                        </label>

                                        {/* Option B: Merge into an existing variant */}
                                        {selectedTargetProduct.variants && selectedTargetProduct.variants.length > 0 && (
                                            <div>
                                                <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginTop: '10px', marginBottom: '8px' }}>
                                                    Ou fusionner directement avec une déclinaison existante (Anti-doublon) :
                                                </div>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
                                                    {selectedTargetProduct.variants.map((v: any) => {
                                                        const isThisVariantSelected = selectedTargetVariantId === v.id;
                                                        return (
                                                            <label
                                                                key={v.id}
                                                                style={{
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'space-between',
                                                                    padding: '8px 12px',
                                                                    background: isThisVariantSelected ? '#f0fdf4' : '#ffffff',
                                                                    border: isThisVariantSelected ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                                                    borderRadius: '8px',
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                    <input
                                                                        type="radio"
                                                                        name="regraftTargetMode"
                                                                        checked={isThisVariantSelected}
                                                                        onChange={() => setSelectedTargetVariantId(v.id)}
                                                                    />
                                                                    <div>
                                                                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                                                                            {v.name}
                                                                        </div>
                                                                        <div style={{ fontSize: '10px', color: '#64748b' }}>
                                                                            SKU: {v.sku} • ID: #{v.id}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                {isThisVariantSelected && (
                                                                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#16a34a', background: '#dcfce7', padding: '2px 8px', borderRadius: '4px' }}>
                                                                        ✓ Fusion ciblée
                                                                    </span>
                                                                )}
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Confirmation Summary & Actions */}
                                {selectedTargetProduct && (
                                    <div style={{ padding: '10px 14px', background: selectedTargetVariantId ? '#f0fdf4' : '#ecfdf5', border: selectedTargetVariantId ? '1px solid #86efac' : '1px solid #a7f3d0', borderRadius: '10px', fontSize: '12px', color: selectedTargetVariantId ? '#166534' : '#065f46', marginBottom: '16px' }}>
                                        {selectedTargetVariantId ? (
                                            <div>
                                                <strong>Action :</strong> L'offre marchande du vendeur sera rattachée à la variante officielle <strong>#{selectedTargetVariantId}</strong> sous <strong>"{selectedTargetProduct.name}"</strong>. La variante doublon vide sera nettoyée.
                                            </div>
                                        ) : (
                                            <div>
                                                <strong>Action :</strong> La déclinaison sera immédiatement déplacée sous la fiche officielle <strong>"{selectedTargetProduct.name}"</strong>.
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setRegraftModalData(null)}
                                        style={{ padding: '10px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                    >
                                        Annuler
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!selectedTargetProduct || isSubmittingRegraft}
                                        onClick={handleConfirmRegraft}
                                        style={{
                                            padding: '10px 20px',
                                            borderRadius: '8px',
                                            border: 'none',
                                            fontSize: '12px',
                                            fontWeight: 800,
                                            cursor: !selectedTargetProduct || isSubmittingRegraft ? 'not-allowed' : 'pointer',
                                            background: !selectedTargetProduct ? '#94a3b8' : '#2563eb',
                                            color: '#ffffff',
                                        }}
                                    >
                                        {isSubmittingRegraft ? 'Transfert en cours...' : 'Confirmer le Greffage ➔'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* TAB 2: CRÉER UNE NOUVELLE FICHE OFFICIELLE DÉDIÉE */}
                        {regraftTab === 'new_official' && (
                            <form onSubmit={handleCreateOfficialAndRegraft} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                <div style={{ fontSize: '12px', color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '10px 14px', borderRadius: '10px' }}>
                                    💡 Renseignez les informations de la nouvelle fiche produit officielle Ahizan. Cette déclinaison (et son offre marchande) y sera directement greffée.
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '12px' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            Nom Officiel du Produit (Catalogue Central) *
                                        </label>
                                        <input
                                            type="text"
                                            required
                                            value={regraftNewTitle}
                                            onChange={e => {
                                                setRegraftNewTitle(e.target.value);
                                                setRegraftNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
                                            }}
                                            placeholder="Ex: Câble de charge rapide 4-en-1 65W..."
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            Slug URL
                                        </label>
                                        <input
                                            type="text"
                                            value={regraftNewSlug}
                                            onChange={e => setRegraftNewSlug(e.target.value)}
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                        />
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            SKU Officiel Central
                                        </label>
                                        <input
                                            type="text"
                                            value={regraftNewSku}
                                            onChange={e => setRegraftNewSku(e.target.value)}
                                            placeholder="Ex: AHZ-CAB-65W"
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            Code EAN-13 (Code-barres)
                                        </label>
                                        <input
                                            type="text"
                                            value={regraftNewEan}
                                            onChange={e => setRegraftNewEan(e.target.value)}
                                            placeholder="Ex: 3700123456789"
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontFamily: 'monospace' }}
                                        />
                                    </div>
                                </div>

                                {/* Multi-Categories Badges */}
                                <div>
                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                        Catégories &amp; Rayons Catalogue (cliquez pour associer) :
                                    </label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '100px', overflowY: 'auto', padding: '8px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                        {(collectionsData?.collections?.items || []).map((col: any) => {
                                            const isSelected = regraftNewCollectionIds.includes(col.id);
                                            return (
                                                <button
                                                    key={col.id}
                                                    type="button"
                                                    onClick={() => {
                                                        if (isSelected) {
                                                            setRegraftNewCollectionIds(regraftNewCollectionIds.filter(id => id !== col.id));
                                                        } else {
                                                            setRegraftNewCollectionIds([...regraftNewCollectionIds, col.id]);
                                                        }
                                                    }}
                                                    style={{
                                                        padding: '4px 10px', borderRadius: '16px', fontSize: '11px', fontWeight: 700, cursor: 'pointer',
                                                        border: isSelected ? '1px solid #059669' : '1px solid #cbd5e1',
                                                        background: isSelected ? '#059669' : '#ffffff',
                                                        color: isSelected ? '#ffffff' : '#334155',
                                                    }}
                                                >
                                                    {isSelected ? '✓ ' : '+ '}{col.name}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Multi-Facets Badges */}
                                {facetsData?.facets?.items && facetsData.facets.items.length > 0 && (
                                    <div>
                                        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            Facettes &amp; Filtres de recherche :
                                        </label>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '100px', overflowY: 'auto', padding: '8px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                            {facetsData.facets.items.map((facet: any) =>
                                                (facet.values || []).map((fv: any) => {
                                                    const isSelected = regraftNewFacetValueIds.includes(fv.id);
                                                    return (
                                                        <button
                                                            key={fv.id}
                                                            type="button"
                                                            onClick={() => {
                                                                if (isSelected) {
                                                                    setRegraftNewFacetValueIds(regraftNewFacetValueIds.filter(id => id !== fv.id));
                                                                } else {
                                                                    setRegraftNewFacetValueIds([...regraftNewFacetValueIds, fv.id]);
                                                                }
                                                            }}
                                                            style={{
                                                                padding: '4px 10px', borderRadius: '16px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
                                                                border: isSelected ? '1px solid #0284c7' : '1px solid #e2e8f0',
                                                                background: isSelected ? '#0284c7' : '#ffffff',
                                                                color: isSelected ? '#ffffff' : '#475569',
                                                            }}
                                                        >
                                                            {facet.name}: {fv.name}
                                                        </button>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div>
                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                        Description Courte
                                    </label>
                                    <input
                                        type="text"
                                        value={regraftNewShortDesc}
                                        onChange={e => setRegraftNewShortDesc(e.target.value)}
                                        placeholder="Accroche commerciale brève..."
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                        Description Détaillée
                                    </label>
                                    <textarea
                                        rows={3}
                                        value={regraftNewDesc}
                                        onChange={e => setRegraftNewDesc(e.target.value)}
                                        placeholder="Description complète du produit..."
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                                    />
                                </div>

                                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="checkbox"
                                        id="regraftNewApproveOfferToggle"
                                        checked={regraftNewApproveOffer}
                                        onChange={e => setRegraftNewApproveOffer(e.target.checked)}
                                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                    />
                                    <label htmlFor="regraftNewApproveOfferToggle" style={{ fontSize: '12px', color: '#0f172a', fontWeight: 700, cursor: 'pointer' }}>
                                        Approuver et activer immédiatement l'offre commerciale du vendeur sur cette nouvelle fiche
                                    </label>
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setRegraftModalData(null)}
                                        style={{ padding: '10px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                    >
                                        Annuler
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isSubmittingRegraft || !regraftNewTitle.trim()}
                                        style={{
                                            padding: '10px 22px',
                                            borderRadius: '8px',
                                            border: 'none',
                                            fontSize: '12px',
                                            fontWeight: 800,
                                            cursor: isSubmittingRegraft || !regraftNewTitle.trim() ? 'not-allowed' : 'pointer',
                                            background: '#059669',
                                            color: '#ffffff',
                                        }}
                                    >
                                        {isSubmittingRegraft ? 'Création en cours...' : '🏛️ Créer la Fiche & Transférer'}
                                    </button>
                                </div>
                            </form>
                        )}

                    </div>
                </div>
            )}

            {/* Modal de Détails Riche pour Déclinaison Vendeur */}
            {selectedDeclinationForDetails && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100000, padding: '20px', backdropFilter: 'blur(4px)' }}>
                    <div style={{ background: '#ffffff', borderRadius: '16px', maxWidth: '650px', width: '100%', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', border: '1px solid #e2e8f0', padding: '24px' }}>
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #e2e8f0', paddingBottom: '16px', marginBottom: '20px' }}>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '18px' }}>📦</span>
                                    <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
                                        Détails de la Déclinaison / Offre
                                    </h3>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                                    <span style={{ fontSize: '12px', color: '#64748b' }}>Réf SKU :</span>
                                    <code style={{ background: '#f1f5f9', padding: '2px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 700, color: '#0284c7' }}>
                                        {selectedDeclinationForDetails.sku || selectedDeclinationForDetails.productVariant?.sku || 'Non défini'}
                                    </code>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedDeclinationForDetails(null)}
                                style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '16px', color: '#64748b' }}
                            >
                                ✕
                            </button>
                        </div>

                        {/* Contenu en Grille */}
                        <div style={{ display: 'grid', gap: '16px' }}>
                            {/* Nom & Options */}
                            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Libellé Déclinaison</div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const variantId = selectedDeclinationForDetails.productVariant?.id || selectedDeclinationForDetails.productVariantId || selectedDeclinationForDetails.id;
                                            const opts = (selectedDeclinationForDetails.productVariant?.options || []).map((o: any) => ({
                                                groupName: o.group?.name || 'Option',
                                                valueName: o.name || o.code
                                            }));
                                            setEditingVariantOptions({
                                                variantId,
                                                variantName: selectedDeclinationForDetails.name || selectedDeclinationForDetails.productVariant?.name,
                                                productName: selectedDeclinationForDetails.product?.name,
                                                productId: selectedDeclinationForDetails.product?.id,
                                                options: opts.length > 0 ? opts : [{ groupName: 'Couleur', valueName: '' }]
                                            });
                                        }}
                                        style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                    >
                                        <span>🎨</span> Modifier Options
                                    </button>
                                </div>
                                <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
                                    {selectedDeclinationForDetails.name || selectedDeclinationForDetails.productVariant?.name || 'Déclinaison Standard'}
                                </div>
                                {selectedDeclinationForDetails.productVariant?.options && selectedDeclinationForDetails.productVariant.options.length > 0 && (
                                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                                        {selectedDeclinationForDetails.productVariant.options.map((opt: any, oIdx: number) => (
                                            <span key={oIdx} style={{ background: '#ffffff', border: '1px solid #cbd5e1', padding: '2px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, color: '#0f172a' }}>
                                                {opt.group?.name || 'Option'}: <strong style={{ color: '#0284c7' }}>{opt.name || opt.code}</strong>
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Photo de la Déclinaison */}
                            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                        🖼️ Photo de la Déclinaison
                                    </div>
                                    {selectedDeclinationForDetails.featuredAsset?.preview ? (
                                        <span style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '10px', fontWeight: 800, padding: '2px 8px', borderRadius: '4px' }}>
                                            📸 Photo personnalisée Vendeur
                                        </span>
                                    ) : (
                                        <span style={{ background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '4px' }}>
                                            🏷️ Photo globale standard
                                        </span>
                                    )}
                                </div>
                                {(() => {
                                    const previewUrl = selectedDeclinationForDetails.featuredAsset?.preview || selectedDeclinationForDetails.productVariant?.featuredAsset?.preview || selectedDeclinationForDetails.product?.featuredAsset?.preview;
                                    if (!previewUrl) {
                                        return (
                                            <div style={{ textAlign: 'center', padding: '16px', color: '#94a3b8', fontSize: '12px', background: '#ffffff', borderRadius: '8px', border: '1px dashed #cbd5e1' }}>
                                                Aucune photo spécifique définie pour cette déclinaison (utilise la photo de la fiche mère).
                                            </div>
                                        );
                                    }
                                    return (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', background: '#ffffff', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                            <a href={previewUrl} target="_blank" rel="noopener noreferrer">
                                                <img
                                                    src={previewUrl}
                                                    alt="Aperçu déclinaison"
                                                    style={{ width: '84px', height: '84px', objectFit: 'contain', borderRadius: '8px', border: selectedDeclinationForDetails.featuredAsset?.preview ? '2px solid #10b981' : '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer' }}
                                                />
                                            </a>
                                            <div>
                                                <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                                                    {selectedDeclinationForDetails.featuredAsset?.preview ? 'Photo soumise spécifiquement par le vendeur pour cette déclinaison' : 'Photo standard issue du catalogue'}
                                                </div>
                                                <a
                                                    href={previewUrl}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    style={{ fontSize: '11px', color: '#2563eb', fontWeight: 700, marginTop: '6px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                >
                                                    🔍 Ouvrir en haute résolution ↗
                                                </a>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Vendeur & Boutique */}
                            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Boutique Vendeur</div>
                                <div style={{ fontSize: '14px', fontWeight: 800, color: '#0284c7', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    🏪 {selectedDeclinationForDetails.vendor?.name || selectedDeclinationForDetails.vendorName || 'Vendeur Marchand'}
                                </div>
                            </div>

                            {/* Tarification & Stock */}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                                <div style={{ background: '#f0fdf4', padding: '12px', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#166534' }}>Prix de Vente</div>
                                    <div style={{ fontSize: '16px', fontWeight: 900, color: '#15803d', marginTop: '4px' }}>
                                        {formatPrice(selectedDeclinationForDetails.price)}
                                    </div>
                                </div>
                                <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b' }}>Stock Disponible</div>
                                    <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
                                        {selectedDeclinationForDetails.stock ?? (selectedDeclinationForDetails.stockOnHand || 0)} unité(s)
                                    </div>
                                </div>
                                <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b' }}>Expédition</div>
                                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
                                        {selectedDeclinationForDetails.deliveryTimeValue || 2} {selectedDeclinationForDetails.deliveryTimeUnit === 'HOURS' ? 'heures' : 'jours'}
                                    </div>
                                </div>
                            </div>

                            {/* Statut & Motif de Refus */}
                            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>Statut actuel de modération :</span>
                                    <span style={{
                                        padding: '4px 10px', borderRadius: '8px', fontSize: '11px', fontWeight: 800,
                                        background: selectedDeclinationForDetails.status === 'approved' ? '#dcfce7' : (selectedDeclinationForDetails.status === 'rejected' ? '#fee2e2' : '#fef3c7'),
                                        color: selectedDeclinationForDetails.status === 'approved' ? '#166534' : (selectedDeclinationForDetails.status === 'rejected' ? '#991b1b' : '#92400e'),
                                    }}>
                                        {selectedDeclinationForDetails.status === 'approved' ? '✅ Approuvée' : (selectedDeclinationForDetails.status === 'rejected' ? '❌ Rejetée' : '⏳ En attente')}
                                    </span>
                                </div>
                                {selectedDeclinationForDetails.rejectionReason && (
                                    <div style={{ marginTop: '10px', padding: '10px', borderRadius: '8px', background: '#fee2e2', border: '1px solid #fca5a5', fontSize: '12px', color: '#991b1b' }}>
                                        <strong>Motif notifié :</strong> {selectedDeclinationForDetails.rejectionReason}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Boutons d'Action */}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '24px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                            <button
                                type="button"
                                onClick={() => setSelectedDeclinationForDetails(null)}
                                style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                            >
                                Fermer
                            </button>
                            {selectedDeclinationForDetails.id && (
                                <>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            const idToReview = selectedDeclinationForDetails.id;
                                            try {
                                                await handleReviewOffer(idToReview, selectedDeclinationForDetails?.product?.id || '', 'approved');
                                                setSelectedDeclinationForDetails(null);
                                            } catch (err: any) {
                                                alert(err.message);
                                            }
                                        }}
                                        style={{ padding: '10px 18px', borderRadius: '10px', border: 'none', background: '#16a34a', color: '#ffffff', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
                                    >
                                        ✅ Valider cette Déclinaison
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const idToReview = selectedDeclinationForDetails.id;
                                            setSelectedDeclinationForDetails(null);
                                            setReviewDecision('rejected');
                                            setRejectScope('specific_offer');
                                            setRejectedOfferIds([idToReview]);
                                        }}
                                        style={{ padding: '10px 18px', borderRadius: '10px', border: 'none', background: '#dc2626', color: '#ffffff', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
                                    >
                                        ❌ Rejeter avec Motif
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Superadmin Interactive Option Groups & Options Configuration Modal */}
            {editingVariantOptions && (() => {
                const currentProductForOptions = products.find(p => p.id === editingVariantOptions.productId);
                const productOptionGroups: Array<{ id: string; name: string; options?: Array<{ id: string; name: string }> }> = currentProductForOptions?.optionGroups || [];
                
                const COMMON_GROUP_PRESETS: Record<string, string[]> = {
                    'Couleur': ['Noir', 'Blanc', 'Bleu', 'Rouge', 'Vert', 'Jaune', 'Gris', 'Rose', 'Marron', 'Orange', 'Violet', 'Doré', 'Argenté', 'Beige', 'Bordeaux', 'Kaki', 'Multicolore', 'Bleu Nuit', 'Gris Sidéral'],
                    'Taille': ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', 'Unique', 'Enfant', 'Adulte', '2-4 ans', '4-6 ans', '6-8 ans', '8-10 ans', '10-12 ans'],
                    'Pointure': ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48'],
                    'Volume': ['30 ml', '50 ml', '100 ml', '200 ml', '250 ml', '330 ml', '500 ml', '750 ml', '1 L', '1.5 L', '2 L', '3 L', '5 L', '10 L', '20 L'],
                    'Capacité': ['16 Go', '32 Go', '64 Go', '128 Go', '256 Go', '512 Go', '1 To', '2 To', '4 Go / 64 Go', '6 Go / 128 Go', '8 Go / 128 Go', '8 Go / 256 Go', '12 Go / 256 Go', '16 Go / 512 Go'],
                    'Poids': ['50 g', '100 g', '200 g', '250 g', '500 g', '1 kg', '2 kg', '5 kg', '10 kg', '25 kg', '50 kg'],
                    'Format': ['Standard', 'Mini', 'Maxi', 'Pack de 2', 'Pack de 3', 'Pack de 4', 'Pack de 5', 'Pack de 6', 'Pack de 10', 'Format voyage', 'Format familial'],
                    'Matière': ['Coton', 'Cuir', 'Soie', 'Polyester', 'Lin', 'Inox', 'Bois', 'Plastique', 'Verre', 'Aluminium', 'Céramique', 'Silicone', 'Or', 'Argent'],
                };

                const allAvailableGroupNames = Array.from(new Set([
                    ...productOptionGroups.map(og => og.name),
                    ...Object.keys(COMMON_GROUP_PRESETS)
                ]));

                return (
                    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 110000, padding: '20px', backdropFilter: 'blur(6px)' }}>
                        <div style={{ background: '#ffffff', borderRadius: '18px', maxWidth: '720px', width: '100%', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)', border: '1px solid #e2e8f0', padding: '24px' }}>
                            {/* Header */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #e2e8f0', paddingBottom: '14px', marginBottom: '16px' }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{ fontSize: '22px' }}>🎨</span>
                                        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
                                            Gestionnaire d'Option Groups & Attributs
                                        </h3>
                                    </div>
                                    <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#64748b' }}>
                                        Définissez et sélectionnez précisément les groupes d'options (Couleur, Taille, etc.) et leurs valeurs correspondantes.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setEditingVariantOptions(null)}
                                    style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '16px', color: '#64748b' }}
                                >
                                    ✕
                                </button>
                            </div>

                            {/* Quick Presets / Product Groups */}
                            <div style={{ marginBottom: '16px', background: '#f8fafc', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <span>⚡</span>
                                    <span>Groupes d'options disponibles :</span>
                                    {productOptionGroups.length > 0 && (
                                        <span style={{ background: '#dbeafe', color: '#1e40af', padding: '1px 6px', borderRadius: '4px', fontSize: '10px' }}>
                                            {productOptionGroups.length} existant(s) sur ce produit
                                        </span>
                                    )}
                                </div>
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    {allAvailableGroupNames.map(grp => {
                                        const isAlreadyInUse = editingVariantOptions.options.some(o => o.groupName.toLowerCase() === grp.toLowerCase());
                                        const isFromProduct = productOptionGroups.some(og => og.name.toLowerCase() === grp.toLowerCase());
                                        return (
                                            <button
                                                key={grp}
                                                type="button"
                                                onClick={() => {
                                                    setEditingVariantOptions(prev => {
                                                        if (!prev) return prev;
                                                        if (isAlreadyInUse) return prev;
                                                        return {
                                                            ...prev,
                                                            options: [...prev.options, { groupName: grp, valueName: '' }]
                                                        };
                                                    });
                                                }}
                                                style={{
                                                    padding: '5px 10px',
                                                    borderRadius: '6px',
                                                    background: isAlreadyInUse ? '#f1f5f9' : (isFromProduct ? '#eff6ff' : '#ffffff'),
                                                    border: isAlreadyInUse ? '1px solid #cbd5e1' : (isFromProduct ? '1px solid #93c5fd' : '1px solid #cbd5e1'),
                                                    fontSize: '11px',
                                                    fontWeight: 700,
                                                    color: isAlreadyInUse ? '#94a3b8' : (isFromProduct ? '#1d4ed8' : '#0284c7'),
                                                    cursor: isAlreadyInUse ? 'default' : 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}
                                                title={isAlreadyInUse ? 'Groupe déjà ajouté' : (isFromProduct ? 'Groupe déjà configuré sur ce produit' : 'Ajouter ce groupe')}
                                            >
                                                {isAlreadyInUse ? '✓ ' : '+ '}
                                                {grp}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Option Rows */}
                            <div style={{ display: 'grid', gap: '14px', marginBottom: '18px' }}>
                                {editingVariantOptions.options.length === 0 ? (
                                    <div style={{ padding: '20px', textAlign: 'center', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', fontSize: '13px', color: '#64748b' }}>
                                        Aucun attribut d'option défini. Cliquez sur un groupe suggéré ci-dessus ou "+ Ajouter une option" ci-dessous.
                                    </div>
                                ) : (
                                    editingVariantOptions.options.map((opt, idx) => {
                                        const grpTrimmed = opt.groupName.trim();
                                        const matchedProductGroup = productOptionGroups.find(og => og.name.toLowerCase() === grpTrimmed.toLowerCase());
                                        const productValues = matchedProductGroup?.options?.map(o => o.name) || [];
                                        
                                        const matchedPresetKey = Object.keys(COMMON_GROUP_PRESETS).find(k => k.toLowerCase() === grpTrimmed.toLowerCase());
                                        const presetValues = matchedPresetKey ? COMMON_GROUP_PRESETS[matchedPresetKey] : [];
                                        
                                        const suggestedValues = Array.from(new Set([...productValues, ...presetValues]));

                                        return (
                                            <div key={idx} style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0', display: 'grid', gap: '10px' }}>
                                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                                                    {/* Group Name input + quick select */}
                                                    <div style={{ flex: '1 1 45%' }}>
                                                        <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                                                            Groupe d'option
                                                        </label>
                                                        <select
                                                            value={allAvailableGroupNames.includes(opt.groupName) ? opt.groupName : (opt.groupName ? '__CUSTOM__' : '')}
                                                            onChange={e => {
                                                                const val = e.target.value;
                                                                setEditingVariantOptions(prev => {
                                                                    if (!prev) return prev;
                                                                    const nextOpts = [...prev.options];
                                                                    nextOpts[idx] = { ...nextOpts[idx], groupName: val === '__CUSTOM__' ? '' : val };
                                                                    return { ...prev, options: nextOpts };
                                                                });
                                                            }}
                                                            style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: 700, color: '#0f172a', background: '#ffffff', boxSizing: 'border-box' }}
                                                        >
                                                            <option value="">-- Choisir un attribut --</option>
                                                            {allAvailableGroupNames.map(g => (
                                                                <option key={g} value={g}>{g}</option>
                                                            ))}
                                                            <option value="__CUSTOM__">✍️ Autre attribut personnalisé...</option>
                                                        </select>
                                                        {(!allAvailableGroupNames.includes(opt.groupName) || opt.groupName === '') && (
                                                            <input
                                                                type="text"
                                                                placeholder="Saisir le nom (ex: Couleur, Taille...)"
                                                                value={opt.groupName}
                                                                onChange={e => {
                                                                    const val = e.target.value;
                                                                    setEditingVariantOptions(prev => {
                                                                        if (!prev) return prev;
                                                                        const nextOpts = [...prev.options];
                                                                        nextOpts[idx] = { ...nextOpts[idx], groupName: val };
                                                                        return { ...prev, options: nextOpts };
                                                                    });
                                                                }}
                                                                style={{ width: '100%', marginTop: '6px', padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, color: '#0f172a', boxSizing: 'border-box' }}
                                                            />
                                                        )}
                                                    </div>

                                                    {/* Value Selector & Input */}
                                                    <div style={{ flex: '1 1 45%' }}>
                                                        <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                                                            Valeur de l'option
                                                        </label>
                                                        
                                                        {suggestedValues.length > 0 ? (
                                                            <div style={{ display: 'grid', gap: '6px' }}>
                                                                <select
                                                                    value={suggestedValues.includes(opt.valueName) ? opt.valueName : '__CUSTOM__'}
                                                                    onChange={e => {
                                                                        const val = e.target.value;
                                                                        if (val === '__CUSTOM__') return;
                                                                        setEditingVariantOptions(prev => {
                                                                            if (!prev) return prev;
                                                                            const nextOpts = [...prev.options];
                                                                            nextOpts[idx] = { ...nextOpts[idx], valueName: val };
                                                                            return { ...prev, options: nextOpts };
                                                                        });
                                                                    }}
                                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: 600, color: '#0f172a', background: '#ffffff', boxSizing: 'border-box' }}
                                                                >
                                                                    <option value="">-- Sélectionner une valeur ({suggestedValues.length}) --</option>
                                                                    {suggestedValues.map(sv => (
                                                                        <option key={sv} value={sv}>
                                                                            {sv} {productValues.includes(sv) ? '(sur ce produit)' : ''}
                                                                        </option>
                                                                    ))}
                                                                    <option value="__CUSTOM__">✍️ Saisie manuelle...</option>
                                                                </select>
                                                                
                                                                <input
                                                                    type="text"
                                                                    placeholder="Ou saisir manuellement (ex: Bleu Nuit, XL...)"
                                                                    value={opt.valueName}
                                                                    onChange={e => {
                                                                        const val = e.target.value;
                                                                        setEditingVariantOptions(prev => {
                                                                            if (!prev) return prev;
                                                                            const nextOpts = [...prev.options];
                                                                            nextOpts[idx] = { ...nextOpts[idx], valueName: val };
                                                                            return { ...prev, options: nextOpts };
                                                                        });
                                                                    }}
                                                                    style={{ width: '100%', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '12px', color: '#0f172a', boxSizing: 'border-box' }}
                                                                />
                                                            </div>
                                                        ) : (
                                                            <input
                                                                type="text"
                                                                placeholder="Ex: Noir, XL, 5L, 128 Go..."
                                                                value={opt.valueName}
                                                                onChange={e => {
                                                                    const val = e.target.value;
                                                                    setEditingVariantOptions(prev => {
                                                                        if (!prev) return prev;
                                                                        const nextOpts = [...prev.options];
                                                                        nextOpts[idx] = { ...nextOpts[idx], valueName: val };
                                                                        return { ...prev, options: nextOpts };
                                                                    });
                                                                }}
                                                                style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', color: '#0f172a', boxSizing: 'border-box' }}
                                                            />
                                                        )}
                                                    </div>

                                                    {/* Delete button */}
                                                    <div style={{ paddingTop: '22px' }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setEditingVariantOptions(prev => {
                                                                    if (!prev) return prev;
                                                                    const nextOpts = prev.options.filter((_, i) => i !== idx);
                                                                    return { ...prev, options: nextOpts };
                                                                });
                                                            }}
                                                            style={{ background: '#fee2e2', border: 'none', color: '#dc2626', width: '36px', height: '36px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '15px' }}
                                                            title="Supprimer cette option"
                                                        >
                                                            🗑️
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* Clickable Quick Value Pills */}
                                                {suggestedValues.length > 0 && (
                                                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center', paddingTop: '4px' }}>
                                                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                                                            Valeurs rapides :
                                                        </span>
                                                        {suggestedValues.slice(0, 12).map(val => {
                                                            const isSelected = opt.valueName.trim().toLowerCase() === val.trim().toLowerCase();
                                                            return (
                                                                <button
                                                                    key={val}
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setEditingVariantOptions(prev => {
                                                                            if (!prev) return prev;
                                                                            const nextOpts = [...prev.options];
                                                                            nextOpts[idx] = { ...nextOpts[idx], valueName: val };
                                                                            return { ...prev, options: nextOpts };
                                                                        });
                                                                    }}
                                                                    style={{
                                                                        padding: '3px 8px',
                                                                        borderRadius: '12px',
                                                                        background: isSelected ? '#16a34a' : '#ffffff',
                                                                        color: isSelected ? '#ffffff' : '#334155',
                                                                        border: isSelected ? '1px solid #16a34a' : '1px solid #cbd5e1',
                                                                        fontSize: '11px',
                                                                        fontWeight: isSelected ? 800 : 600,
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.1s ease'
                                                                    }}
                                                                >
                                                                    {val}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })
                                )}
                            </div>

                            {/* Add option button */}
                            <button
                                type="button"
                                onClick={() => {
                                    setEditingVariantOptions(prev => {
                                        if (!prev) return prev;
                                        return {
                                            ...prev,
                                            options: [...prev.options, { groupName: '', valueName: '' }]
                                        };
                                    });
                                }}
                                style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1px dashed #3b82f6', background: '#eff6ff', color: '#1d4ed8', fontSize: '13px', fontWeight: 800, cursor: 'pointer', marginBottom: '18px' }}
                            >
                                ➕ Ajouter un groupe d'option supplémentaire
                            </button>

                            {/* Preview */}
                            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '12px', padding: '12px 16px', marginBottom: '20px' }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, color: '#166534' }}>
                                    Aperçu en temps réel du libellé de la déclinaison :
                                </div>
                                <div style={{ fontSize: '14px', fontWeight: 800, color: '#15803d', marginTop: '3px' }}>
                                    {editingVariantOptions.productName || 'Produit'} – {editingVariantOptions.options.map(o => o.valueName.trim()).filter(Boolean).join(' / ') || 'Standard'}
                                </div>
                            </div>

                            {/* Actions */}
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                                <button
                                    type="button"
                                    onClick={() => setEditingVariantOptions(null)}
                                    style={{ padding: '10px 18px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', color: '#475569' }}
                                >
                                    Annuler
                                </button>
                                <button
                                    type="button"
                                    disabled={isSavingVariantOptions}
                                    onClick={() => handleSaveVariantOptions(
                                        editingVariantOptions.variantId,
                                        editingVariantOptions.options,
                                        editingVariantOptions.productId
                                    )}
                                    style={{ padding: '10px 22px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#ffffff', fontSize: '12px', fontWeight: 800, cursor: isSavingVariantOptions ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                                >
                                    <span>{isSavingVariantOptions ? '⏳' : '💾'}</span>
                                    <span>{isSavingVariantOptions ? 'Enregistrement...' : 'Enregistrer les Options & Attributs'}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Superadmin Interactive Image Cropper Modal */}
            {adminCropState && (
                <AdminImageCropModal
                    imageSrc={adminCropState.currentSrc}
                    file={adminCropState.currentFile}
                    onClose={() => setAdminCropState(null)}
                    onCropComplete={handleAdminCropComplete}
                    onSkip={handleAdminCropComplete}
                />
            )}

            {/* Ahizan AI Product Copilot Assistant Modal */}
            <AIProductAssistantModal
                productId={aiAssistantProductId}
                isOpen={isAiAssistantOpen}
                onClose={() => {
                    setIsAiAssistantOpen(false);
                    setAiAssistantProductId(null);
                }}
                onApplySuggestions={handleApplyAiSuggestions}
            />

        </div>
    );
}
