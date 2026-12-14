import {Suspense} from "react";
import {FacetFilters} from "@/components/commerce/facet-filters";
import {ProductGridSkeleton} from "@/components/shared/product-grid-skeleton";
import {ProductGrid} from "@/components/commerce/product-grid";
import {buildSearchInput, getCurrentPage} from "@/lib/search-helpers";
import {query} from "@/lib/vendure/api";
import {SearchProductsQuery} from "@/lib/vendure/queries";

interface SearchResultsProps {
    searchParams: Promise<{
        [key: string]: string | string[] | undefined;
    }>
}

export async function SearchResults({searchParams}: SearchResultsProps) {
    const searchParamsResolved = await searchParams;
    const page = getCurrentPage(searchParamsResolved);

    const rawMinPrice = typeof searchParamsResolved.minPrice === 'string' ? searchParamsResolved.minPrice.trim() : '';
    const rawMaxPrice = typeof searchParamsResolved.maxPrice === 'string' ? searchParamsResolved.maxPrice.trim() : '';
    const parsedMinPrice = rawMinPrice ? Number(rawMinPrice) : undefined;
    const parsedMaxPrice = rawMaxPrice ? Number(rawMaxPrice) : undefined;
    const minPrice = parsedMinPrice !== undefined && Number.isFinite(parsedMinPrice) ? parsedMinPrice : undefined;
    const maxPrice = parsedMaxPrice !== undefined && Number.isFinite(parsedMaxPrice) ? parsedMaxPrice : undefined;
    const hasPriceFilter = minPrice !== undefined || maxPrice !== undefined;

    const searchInput = buildSearchInput({searchParams: searchParamsResolved});
    const take = searchInput.take;

    // Vendure SearchInput does not support minPrice/maxPrice; fetch a larger candidate pool for client-side price filtering & pagination
    if (hasPriceFilter) {
        searchInput.take = 100;
        searchInput.skip = 0;
    }

    const productDataPromise = query(SearchProductsQuery, {
        input: searchInput
    });


    return (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
            {/* Filters Sidebar */}
            <aside className="lg:col-span-1">
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted rounded-lg"/>}>
                    <FacetFilters productDataPromise={productDataPromise}/>
                </Suspense>
            </aside>

            {/* Product Grid */}
            <div className="lg:col-span-3">
                <Suspense fallback={<ProductGridSkeleton/>}>
                    <ProductGrid 
                        productDataPromise={productDataPromise} 
                        currentPage={page} 
                        take={take}
                        minPrice={minPrice}
                        maxPrice={maxPrice}
                        pageType="SEARCH"
                        serverPaginated={!hasPriceFilter}
                    />
                </Suspense>
            </div>
        </div>
    )
}