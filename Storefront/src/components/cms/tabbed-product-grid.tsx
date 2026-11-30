"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { ChevronRight, ChevronLeft, Flame, Zap, Compass } from "lucide-react";
import { AhizanCartIcon } from "@/components/icons/AhizanCartIcon";
import { DenseProductCard } from "@/components/commerce/dense-product-card";
import { ProductCard } from "@/components/commerce/product-card";
import { MasterProductCard } from "@/components/commerce/master-product-card";
import { processAndResolveDisplayItems } from "@/lib/vendure/display-engine";
import { expandProductsWithSellerOffers } from "@/lib/vendure/seller-offers";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useThemeSettings } from '@/components/providers/theme-provider';
import { getAssetUrl, getShopApiUrl } from '@/lib/vendure/api-utils';
import { useLocation } from '@/contexts/location-context';
import { fetchWithClientCache } from '@/lib/vendure/client-cache';

interface TabConfig {
    id: string;
    label: string;
    icon?: string;
    filterType: string;
    collectionSlug?: string;
    collectionIds?: string[];
    facetValueIds?: string[];
    take: number;
}

interface TabbedProductGridProps {
    title?: string;
    subtitle?: string;
    badgeText?: string;
    badgeBgColor?: string;
    badgeTextColor?: string;
    headerStyle?: string;
    enableTabs?: boolean;
    layout?: string;
    columns?: number;
    cardStyle?: string;
    tabs: TabConfig[];
    defaultTabIndex?: number;
    tabStyle?: 'pill' | 'underline' | 'boxed' | 'cdiscount' | 'pill-cdiscount' | string;
    tabColor?: string;
    tabActiveColor?: string;
    marketId?: string;
    locationId?: string;
    autoplaySpeed?: number | string;
    initialProducts?: any[];
}

function formatCFA(price: number): string {
    return new Intl.NumberFormat('fr-FR', {
        style: 'currency',
        currency: 'XOF',
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    }).format(price);
}

export function TabbedProductGrid(props: TabbedProductGridProps) {
    const { selectedLocation } = useLocation();
    const defaultTabId = props.tabs?.[props.defaultTabIndex || 0]?.id || '';
    const [activeTab, setActiveTab] = useState(defaultTabId);
    const hasInitial = Boolean(props.initialProducts && props.initialProducts.length > 0 && defaultTabId);
    const [productsMap, setProductsMap] = useState<Record<string, any[]>>(
        hasInitial ? { [defaultTabId]: props.initialProducts! } : {}
    );
    const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>(
        hasInitial ? { [defaultTabId]: false } : {}
    );
    const themeSettings = useThemeSettings();
    const defaultImage = themeSettings?.defaultProductImage;
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    const scroll = (direction: 'left' | 'right') => {
        if (scrollContainerRef.current) {
            const { current } = scrollContainerRef;
            const scrollAmount = current.clientWidth * 0.8;
            current.scrollBy({ left: direction === 'left' ? -scrollAmount : scrollAmount, behavior: 'smooth' });
        }
    };

    // Carousel Autoplay
    useEffect(() => {
        const speed = Number(props.autoplaySpeed || 0);
        if (props.layout !== 'carousel' || speed <= 0) return;

        const interval = setInterval(() => {
            if (scrollContainerRef.current) {
                const maxScrollLeft = scrollContainerRef.current.scrollWidth - scrollContainerRef.current.clientWidth;
                if (scrollContainerRef.current.scrollLeft >= maxScrollLeft - 10) {
                    scrollContainerRef.current.scrollTo({ left: 0, behavior: 'smooth' });
                } else {
                    scroll('right');
                }
            }
        }, speed);

        return () => clearInterval(interval);
    }, [props.layout, props.autoplaySpeed]);

    const fetchProducts = useCallback(async (tab: TabConfig) => {
        if (!tab) return;
        setLoadingMap(prev => ({ ...prev, [tab.id]: true }));

        const take = tab.take || 10;
        const collectionSlug = tab.collectionSlug || '';
        const collectionIds = tab.collectionIds || [];
        const selectionMode = (tab as any).selectionMode || (tab.filterType === 'FEATURED' || tab.filterType === 'BEST_SELLERS' || tab.filterType === 'AUTOMATIC' ? 'AUTOMATIC' : 'COLLECTIONS');
        const manualProductIds = (tab as any).manualProductIds || [];

        const searchQuery = `
            query GetTabProducts($input: SearchInput!) {
                search(input: $input) {
                    items {
                        productId
                        productName
                        productVariantId
                        productVariantName
                        slug
                        productAsset { id preview }
                        productVariantAsset { id preview }
                        priceWithTax {
                            __typename
                            ... on PriceRange { min max }
                            ... on SinglePrice { value }
                        }
                        currencyCode
                        facetValueIds
                        inStock
                    }
                }
            }
        `;

        const shopApiUrl = getShopApiUrl();
        const candidateTake = Math.min(Math.max(take * 2, 16), 32);

        const fetchForCollection = async (collectionId?: string) => {
            const input: any = {
                groupByProduct: false,
                take: candidateTake,
            };

            if (collectionId && String(collectionId).trim() !== '' && String(collectionId) !== 'undefined') {
                input.collectionId = String(collectionId);
            } else if (collectionSlug && collectionSlug.trim() !== '') {
                input.collectionSlug = collectionSlug;
            }

            if (tab.facetValueIds && tab.facetValueIds.length > 0) {
                input.facetValueIds = tab.facetValueIds;
            }

            try {
                const data = await fetchWithClientCache(shopApiUrl, searchQuery, { input });
                let items = data?.search?.items || [];
                
                // Fallback for when Vendure search index is empty but collection has direct variants
                if (items.length === 0 && collectionSlug) {
                    const fallbackQuery = `
                        query GetFallback($slug: String!, $take: Int!) {
                            collection(slug: $slug) {
                                productVariants(options: { take: $take }) {
                                    items {
                                        product { id name slug assets { preview } }
                                        priceWithTax
                                        currencyCode
                                    }
                                }
                            }
                        }
                    `;
                    const fallbackData = await fetchWithClientCache(shopApiUrl, fallbackQuery, { slug: collectionSlug, take: candidateTake });
                    const variants = fallbackData?.collection?.productVariants?.items || [];
                    if (variants.length > 0) {
                        items = variants.map((v: any) => ({
                            productId: v.product.id,
                            productName: v.product.name,
                            slug: v.product.slug,
                            productAsset: v.product.assets?.[0],
                            priceWithTax: { __typename: 'SinglePrice', value: v.priceWithTax },
                            currencyCode: v.currencyCode,
                            inStock: true,
                            collectionIds: [],
                            facetValueIds: []
                        }));
                    }
                }
                
                return items;
            } catch (err) {
                console.error('Error fetching tab products:', err);
                return [];
            }
        };

        const fetchManualProducts = async () => {
            if (manualProductIds.length === 0) return [];
            try {
                const manualQuery = `
                    query GetManualProducts($ids: [ID!]!) {
                        products(options: { filter: { id: { in: $ids } } }) {
                            items {
                                id
                                name
                                slug
                                featuredAsset { id preview }
                                variants {
                                    id
                                    name
                                    priceWithTax
                                    featuredAsset { id preview }
                                    options {
                                        id
                                        name
                                        code
                                        group { id name }
                                    }
                                }
                                customFields {
                                    vendor {
                                        id
                                        name
                                        physicalMarket { id name }
                                        location { id name }
                                    }
                                }
                            }
                        }
                    }
                `;
                const data = await fetchWithClientCache(shopApiUrl, manualQuery, { ids: manualProductIds.map(String) });
                return (data?.products?.items || []).map((p: any) => ({
                    productId: p.id,
                    productName: p.name,
                    slug: p.slug,
                    productAsset: p.featuredAsset,
                    variants: p.variants,
                    priceWithTax: { __typename: 'SinglePrice', value: p.variants?.[0]?.priceWithTax || 0 },
                    currencyCode: 'XOF',
                    inStock: true,
                    collectionIds: [],
                    facetValueIds: [],
                    vendorName: p.customFields?.vendor?.name || null,
                    marketName: p.customFields?.vendor?.physicalMarket?.name || null,
                    locationName: p.customFields?.vendor?.location?.name || null
                }));
            } catch (err) {
                console.error('Error fetching manual products for hybrid tab:', err);
                return [];
            }
        };

        try {
            if (selectionMode === 'AUTOMATIC') {
                const marketId = props.marketId || selectedLocation?.marketId || (selectedLocation?.type === 'MARKET' ? selectedLocation.id : null);
                const locationId = props.locationId || selectedLocation?.geoZoneId || (selectedLocation && selectedLocation.type !== 'MARKET' ? selectedLocation.id : null);
                let items: any[] = [];
                
                if (selectedLocation || marketId || locationId) {
                    const localQuery = `
                        query GetLocalProducts($marketId: ID, $locationId: ID, $latitude: Float, $longitude: Float) {
                            vendors(
                                marketId: $marketId, 
                                locationId: $locationId, 
                                latitude: $latitude, 
                                longitude: $longitude,
                                options: { filter: { status: { eq: "APPROVED" } }, take: 50 }
                            ) {
                                items {
                                    id
                                    name
                                    physicalMarket { id name }
                                    location { id name }
                                    products {
                                        id
                                        name
                                        slug
                                        featuredAsset { preview }
                                        variants {
                                            id
                                            name
                                            priceWithTax
                                            featuredAsset { preview }
                                            options {
                                                id
                                                name
                                                code
                                                group { id name }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    `;
                    const result = await fetchWithClientCache(shopApiUrl, localQuery, { 
                        marketId: marketId ? String(marketId) : undefined, 
                        locationId: locationId ? String(locationId) : undefined,
                        latitude: selectedLocation?.latitude ? Number(selectedLocation.latitude) : undefined,
                        longitude: selectedLocation?.longitude ? Number(selectedLocation.longitude) : undefined
                    });
                    const vendorsList = result?.vendors?.items || [];
                    items = vendorsList.flatMap((v: any) => (v.products || []).map((p: any) => ({
                        productId: p.id,
                        productName: p.name,
                        slug: p.slug,
                        productAsset: p.featuredAsset,
                        variants: p.variants,
                        priceWithTax: { __typename: 'SinglePrice', value: p.variants?.[0]?.priceWithTax || 0 },
                        currencyCode: 'XOF',
                        inStock: true,
                        collectionIds: [],
                        facetValueIds: [],
                        vendorName: v.name,
                        marketName: v.physicalMarket?.name || null,
                        locationName: v.location?.name || null
                    })));
                }

                // In AUTOMATIC mode, always fetch additional catalog candidates from search to supplement vendors
                const fallbackSearchInput: any = {
                    groupByProduct: false,
                    take: candidateTake,
                };
                if (tab.filterType === 'BEST_SELLERS' || tab.filterType === 'FEATURED') {
                    fallbackSearchInput.sort = { price: 'DESC' };
                }
                const resultFallback = await fetchWithClientCache(shopApiUrl, searchQuery, { input: fallbackSearchInput }).catch(() => null);
                const searchCandidates = resultFallback?.search?.items || [];
                const seenItemKeys = new Set<string>();
                const deduplicatedItems: any[] = [];
                for (const it of [...items, ...searchCandidates]) {
                    const k = String(it.productId || it.product?.id || it.id || '');
                    if (k && seenItemKeys.has(k)) continue;
                    if (k) seenItemKeys.add(k);
                    deduplicatedItems.push(it);
                }
                items = deduplicatedItems;

                const displayContext = {
                    userLat: selectedLocation?.latitude ? Number(selectedLocation.latitude) : undefined,
                    userLon: selectedLocation?.longitude ? Number(selectedLocation.longitude) : undefined,
                    marketId: selectedLocation?.marketId || (selectedLocation?.type === 'MARKET' ? selectedLocation.id : undefined),
                    locationId: selectedLocation?.geoZoneId || (selectedLocation && selectedLocation.type !== 'MARKET' ? selectedLocation.id : undefined),
                    communeName: selectedLocation?.commune || selectedLocation?.name,
                    limit: take,
                };
                const resolved = await expandProductsWithSellerOffers(items, displayContext);
                setProductsMap(prev => ({ ...prev, [tab.id]: resolved.slice(0, take) }));
            } else if (selectionMode === 'PRODUCTS') {
                const items = await fetchManualProducts();
                const displayContext = {
                    userLat: selectedLocation?.latitude ? Number(selectedLocation.latitude) : undefined,
                    userLon: selectedLocation?.longitude ? Number(selectedLocation.longitude) : undefined,
                    marketId: selectedLocation?.marketId || (selectedLocation?.type === 'MARKET' ? selectedLocation.id : undefined),
                    locationId: selectedLocation?.geoZoneId || (selectedLocation && selectedLocation.type !== 'MARKET' ? selectedLocation.id : undefined),
                    communeName: selectedLocation?.commune || selectedLocation?.name,
                    limit: take,
                };
                const resolved = await expandProductsWithSellerOffers(items, displayContext);
                setProductsMap(prev => ({ ...prev, [tab.id]: resolved.slice(0, take) }));
            } else if (selectionMode === 'HYBRID') {
                const [collectionItems, manualItems] = await Promise.all([
                    (async () => {
                        if (collectionIds.length > 0) {
                            const promises = collectionIds.map((id: string) => fetchForCollection(id));
                            const results = await Promise.all(promises);
                            return results.flat();
                        } else {
                            return await fetchForCollection();
                        }
                    })(),
                    fetchManualProducts()
                ]);
                
                const items = [...manualItems, ...collectionItems];
                const displayContext = {
                    userLat: selectedLocation?.latitude ? Number(selectedLocation.latitude) : undefined,
                    userLon: selectedLocation?.longitude ? Number(selectedLocation.longitude) : undefined,
                    marketId: selectedLocation?.marketId || (selectedLocation?.type === 'MARKET' ? selectedLocation.id : undefined),
                    locationId: selectedLocation?.geoZoneId || (selectedLocation && selectedLocation.type !== 'MARKET' ? selectedLocation.id : undefined),
                    communeName: selectedLocation?.commune || selectedLocation?.name,
                    limit: take,
                };
                const resolved = await expandProductsWithSellerOffers(items, displayContext);
                setProductsMap(prev => ({ ...prev, [tab.id]: resolved.slice(0, take) }));
            } else {
                // COLLECTIONS
                let items: any[] = [];
                if (collectionIds.length > 0) {
                    const promises = collectionIds.map((id: string) => fetchForCollection(id));
                    const results = await Promise.all(promises);
                    items = results.flat();
                } else {
                    items = await fetchForCollection();
                }
                const displayContext = {
                    userLat: selectedLocation?.latitude ? Number(selectedLocation.latitude) : undefined,
                    userLon: selectedLocation?.longitude ? Number(selectedLocation.longitude) : undefined,
                    marketId: selectedLocation?.marketId || (selectedLocation?.type === 'MARKET' ? selectedLocation.id : undefined),
                    locationId: selectedLocation?.geoZoneId || (selectedLocation && selectedLocation.type !== 'MARKET' ? selectedLocation.id : undefined),
                    communeName: selectedLocation?.commune || selectedLocation?.name,
                    limit: take,
                };
                const resolved = await expandProductsWithSellerOffers(items, displayContext);
                const sortedByImage = [...resolved].sort((a, b) => {
                    const hasImgA = Boolean(a.featuredAsset?.preview || a.productAsset?.preview || a.winningOffer?.featuredAsset?.preview);
                    const hasImgB = Boolean(b.featuredAsset?.preview || b.productAsset?.preview || b.winningOffer?.featuredAsset?.preview);
                    if (hasImgA && !hasImgB) return -1;
                    if (!hasImgA && hasImgB) return 1;
                    return 0;
                });
                setProductsMap(prev => ({ ...prev, [tab.id]: sortedByImage.slice(0, take) }));
            }
        } catch (err) {
            console.error('Error in fetchProducts workflow:', err);
        } finally {
            setLoadingMap(prev => ({ ...prev, [tab.id]: false }));
        }
    }, [selectedLocation]);

    // Fetch active tab lazily when needed, and refetch when tabs or selectedLocation changes
    useEffect(() => {
        if (!props.tabs || props.tabs.length === 0) return;
        const currentTab = props.tabs.find(t => t.id === activeTab) || props.tabs[0];
        if (currentTab) {
            // Only fetch if products are not already populated from server initialProducts
            if (!productsMap[currentTab.id] || productsMap[currentTab.id].length === 0) {
                fetchProducts(currentTab);
            }
        }
    }, [activeTab, JSON.stringify(props.tabs), selectedLocation?.id, selectedLocation?.latitude, selectedLocation?.longitude, selectedLocation?.name]);

    if (!props.tabs || props.tabs.length === 0) return null;

    const columns = props.columns || 5;
    const colClasses: Record<number, string> = {
        3: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7',
        4: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7',
        5: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7',
        6: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8',
    };
    const gridClass = colClasses[columns] || colClasses[5];
    const tabStyle = props.tabStyle || 'pill';

    const renderGrid = (tab: TabConfig) => {
        const products = productsMap[tab.id] || [];
        const loading = loadingMap[tab.id] ?? true;

        if (loading) {
            if (props.layout === 'carousel') {
                return (
                    <div 
                        className={`flex overflow-x-auto snap-x snap-mandatory ${props.cardStyle === 'dense' ? 'gap-2 md:gap-3' : 'gap-2.5 sm:gap-3.5 md:gap-4'} pb-4`}
                        style={{
                            scrollbarWidth: 'none',
                            msOverflowStyle: 'none',
                        } as React.CSSProperties}
                    >
                        {Array.from({ length: 8 }).map((_, i) => (
                            <div key={i} className={
                                props.cardStyle === 'dense'
                                ? "snap-start flex-shrink-0 w-[100px] sm:w-[120px] md:w-[140px] lg:w-[160px]"
                                : "snap-start flex-shrink-0 w-[140px] sm:w-[160px] md:w-[175px] lg:w-[185px]"
                            }>
                                <Card className="overflow-hidden h-full">
                                    <Skeleton className="aspect-[4/3] w-full" />
                                    <CardContent className="p-1.5 space-y-1.5">
                                        <Skeleton className="h-2 w-3/4" />
                                        <Skeleton className="h-2.5 w-1/2" />
                                    </CardContent>
                                </Card>
                            </div>
                        ))}
                    </div>
                );
            }
            return (
                <div className={`grid ${gridClass} ${props.cardStyle === 'dense' ? 'gap-2 md:gap-3' : 'gap-2.5 sm:gap-3.5 md:gap-4'}`}>
                    {Array.from({ length: tab.take || 10 }).map((_, i) => (
                        <Card key={i} className="overflow-hidden">
                            <Skeleton className="aspect-[4/3]" />
                            <CardContent className="p-2 space-y-1.5">
                                <Skeleton className="h-2 w-3/4" />
                                <Skeleton className="h-2.5 w-1/2" />
                            </CardContent>
                        </Card>
                    ))}
                </div>
            );
        }

        if (products.length === 0) {
            return (
                <div className="text-center py-12 text-muted-foreground text-sm bg-muted/20 rounded-xl border border-border/30">
                    Aucun produit disponible dans cette sélection pour le moment.
                </div>
            );
        }

        if (props.layout === 'carousel') {
            return (
                <div className="relative group/carousel">
                    {/* Left Navigation Arrow */}
                    <button 
                        onClick={() => scroll('left')}
                        className="absolute left-0 top-1/2 -translate-y-1/2 -ml-4 z-20 bg-white shadow-lg rounded-full p-2 border border-border/50 text-foreground hover:bg-muted hover:scale-110 transition-all opacity-0 group-hover/carousel:opacity-100 hidden md:flex items-center justify-center"
                        aria-label="Défiler vers la gauche"
                    >
                        <ChevronLeft className="w-5 h-5" />
                    </button>

                    {/* Right Navigation Arrow */}
                    <button 
                        onClick={() => scroll('right')}
                        className="absolute right-0 top-1/2 -translate-y-1/2 -mr-4 z-20 bg-white shadow-lg rounded-full p-2 border border-border/50 text-foreground hover:bg-muted hover:scale-110 transition-all opacity-0 group-hover/carousel:opacity-100 hidden md:flex items-center justify-center"
                        aria-label="Défiler vers la droite"
                    >
                        <ChevronRight className="w-5 h-5" />
                    </button>

                    <div 
                        ref={scrollContainerRef}
                        className={`flex overflow-x-auto snap-x snap-mandatory ${props.cardStyle === 'dense' ? 'gap-2 md:gap-3' : 'gap-2.5 sm:gap-3.5 md:gap-4'} pb-4`}
                        style={{
                            scrollbarWidth: 'none',
                            msOverflowStyle: 'none',
                        } as React.CSSProperties}
                    >
                        {products.map((p: any, idx: number) => (
                            <div key={p.id || `${p.productId}-${p.productVariantId || idx}`} className={
                                props.cardStyle === 'dense' 
                                ? "snap-start flex-shrink-0 w-[100px] sm:w-[120px] md:w-[140px] lg:w-[160px]"
                                : "snap-start flex-shrink-0 w-[140px] sm:w-[160px] md:w-[175px] lg:w-[185px]"
                            }>
                                {props.cardStyle === 'dense' ? (
                                    <DenseProductCard product={p} />
                                ) : (
                                    <MasterProductCard item={p} config={props} />
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            );
        }

        return (
            <div className={`grid ${gridClass} ${props.cardStyle === 'dense' ? 'gap-2 md:gap-3' : 'gap-2.5 sm:gap-3.5 md:gap-4'}`}>
                {products.map((p: any, idx: number) =>
                    props.cardStyle === 'dense' ? (
                        <DenseProductCard key={p.id || `${p.productId}-${p.productVariantId || idx}`} product={p} />
                    ) : (
                        <MasterProductCard key={p.id || `${p.productId}-${p.productVariantId || idx}`} item={p} config={props} />
                    )
                )}
            </div>
        );
    };

    const showTabs = props.enableTabs !== false && props.tabs && props.tabs.length > 1;
    const badgeText = props.badgeText && props.badgeText.trim() !== '' ? props.badgeText : null;
    const badgeBgColor = props.badgeBgColor || '#e31837';
    const badgeTextColor = props.badgeTextColor || '#ffffff';

    return (
        <section className="w-full max-w-[1720px] mx-auto px-3 sm:px-4 md:px-6 lg:px-8 py-2 md:py-3">
            {(props.title || props.subtitle) && (
                <div className="mb-3.5 flex items-center gap-2.5 sm:gap-3">
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900/40 flex items-center justify-center shrink-0 p-1.5 shadow-xs">
                        {props.title && (props.title.toLowerCase().includes('recommand') || props.title.toLowerCase().includes('découvert')) ? (
                            <Compass className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[1.75] text-red-600" />
                        ) : (
                            <AhizanCartIcon className="w-full h-full" />
                        )}
                    </div>
                    <div className="flex flex-col min-w-0">
                        {props.title && props.title.trim() !== '' && (
                            <h2 className="text-base sm:text-lg md:text-xl font-bold tracking-tight text-gray-900 dark:text-white leading-tight truncate max-w-[220px] sm:max-w-md">
                                {props.title.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}]/gu, '').trim()}
                            </h2>
                        )}
                        {props.subtitle && props.subtitle.trim() !== '' && (
                            <p className="font-medium text-[11px] sm:text-xs md:text-sm text-gray-500 dark:text-gray-400 mt-0.5 max-w-[260px] sm:max-w-xl leading-snug line-clamp-1 sm:line-clamp-2">
                                {props.subtitle.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}]/gu, '').trim()}
                            </p>
                        )}
                    </div>
                </div>
            )}

            <Tabs value={activeTab} onValueChange={setActiveTab}>
                {showTabs && (
                    <div className="w-full pb-1 mb-3">
                        <TabsList className="w-full sm:w-auto flex items-center justify-start bg-transparent! border-0! p-0! shadow-none! gap-1 sm:gap-1.5">
                            {props.tabs.map((tab) => (
                                <TabsTrigger
                                    key={tab.id}
                                    value={tab.id}
                                    className="flex-1 sm:flex-initial text-center justify-center rounded-full px-3 sm:px-4 py-1.5 font-bold text-[11px] sm:text-sm whitespace-nowrap transition-all border-0 data-[state=active]:bg-[#0f172a] dark:data-[state=active]:bg-white data-[state=active]:text-white dark:data-[state=active]:text-[#0f172a] data-[state=active]:shadow-sm data-[state=inactive]:text-slate-700 dark:data-[state=inactive]:text-slate-300 data-[state=inactive]:bg-transparent hover:data-[state=inactive]:bg-slate-100 dark:hover:data-[state=inactive]:bg-slate-800/60"
                                >
                                    {tab.icon && <span className="mr-1">{tab.icon}</span>}
                                    <span className="truncate">{tab.label.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}]/gu, '').trim()}</span>
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </div>
                )}

                {props.tabs.map((tab) => (
                    <TabsContent key={tab.id} value={tab.id} className="mt-0">
                        {renderGrid(tab)}
                    </TabsContent>
                ))}
            </Tabs>
        </section>
    );
}
