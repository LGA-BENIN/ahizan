import { query } from '@/lib/vendure/api';
import { GetMyVendorProductQuery } from '@/lib/vendure/vendor-product-mutations';
import { GetCollectionsTreeQuery } from '@/lib/vendure/queries';
import { fetchMarketplaceSettings } from '@/lib/vendure/vendor-product-mutations';
import { getAuthToken } from '@/lib/auth';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import EditProductForm from '@/components/dashboard/products/edit-form';
import CreateProductForm from '@/components/dashboard/products/create-form';

interface EditProductPageProps {
    params: Promise<{ id: string }>;
}

export const dynamic = 'force-dynamic';

export default async function EditProductPage({ params }: EditProductPageProps) {
    const { id } = await params;
    const token = await getAuthToken();

    // Parallel fetch
    const [productResult, collectionsResult, marketplaceSettings] = await Promise.all([
        query(GetMyVendorProductQuery, { id }, { token }).catch((err) => {
            console.error('[EditProductPage] Failed to fetch product:', err);
            return { data: { myVendorProduct: null } };
        }),
        query(GetCollectionsTreeQuery, {}, { token }).catch((err) => {
            console.error('[EditProductPage] Failed to fetch collections:', err);
            return { data: null };
        }),
        fetchMarketplaceSettings().catch(() => ({ minimumMarketplacePrice: 300, minimumMarketplaceStock: 1 }))
    ]);

    const product = productResult.data?.myVendorProduct;
    const collectionTree = (collectionsResult?.data as any)?.cmsCollectionsTree || [];

    if (!product) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
                <p className="text-muted-foreground font-medium">Produit non trouvé</p>
                <Link href="/dashboard/products">
                    <Button variant="outline">Retour aux produits</Button>
                </Link>
            </div>
        );
    }

    const approvalStatus = product.customFields?.approvalStatus || 'pending';
    const rejectionReason = product.customFields?.rejectionReason;
    const isEditableFullProduct =
        approvalStatus === 'draft' ||
        approvalStatus === 'pending' ||
        approvalStatus === 'rejected' ||
        approvalStatus === 'correction_requested' ||
        approvalStatus === 'needs_information' ||
        approvalStatus === 'suspended';

    if (isEditableFullProduct) {
        const statusConfig: Record<string, { badge: string; badgeClass: string; title: string; subtitle: string }> = {
            draft: {
                badge: 'Brouillon',
                badgeClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
                title: 'Poursuivre la création de mon article',
                subtitle: 'Reprenez la configuration de votre fiche produit et déclinaisons avant soumission',
            },
            pending: {
                badge: 'En attente de validation',
                badgeClass: 'bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700',
                title: 'Modifier ma proposition en attente',
                subtitle: 'Vous pouvez modifier votre fiche produit, vos photos et vos déclinaisons tant qu\'elle n\'est pas encore validée',
            },
            rejected: {
                badge: 'Refusé — À corriger',
                badgeClass: 'bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300 border-red-300 dark:border-red-700',
                title: 'Corriger et soumettre à nouveau',
                subtitle: 'Modifiez les éléments demandés ci-dessous puis soumettez votre fiche pour validation',
            },
            correction_requested: {
                badge: 'Correction demandée',
                badgeClass: 'bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700',
                title: 'Corriger ma fiche produit',
                subtitle: 'Ahizan vous demande une correction : modifiez votre fiche puis soumettez-la à nouveau',
            },
            needs_information: {
                badge: 'Informations demandées',
                badgeClass: 'bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700',
                title: 'Compléter ma fiche produit',
                subtitle: 'Ahizan a besoin d\'informations complémentaires avant de valider votre fiche',
            },
            suspended: {
                badge: 'Suspendu — Action requise',
                badgeClass: 'bg-orange-100 dark:bg-orange-900/30 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-700',
                title: 'Corriger le produit suspendu',
                subtitle: 'Apportez les corrections demandées ci-dessous pour demander une réactivation',
            },
        };
        const cfg = statusConfig[approvalStatus] || statusConfig.pending;

        return (
            <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                <div className="flex items-center gap-4">
                    <Link href="/dashboard/products">
                        <Button variant="ghost" size="icon" className="rounded-full bg-muted/50 hover:bg-muted cursor-pointer">
                            <ChevronLeft className="w-5 h-5" />
                        </Button>
                    </Link>
                    <div>
                        <div className="flex items-center gap-2">
                            <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${cfg.badgeClass}`}>
                                {cfg.badge}
                            </span>
                        </div>
                        <h1 className="text-3xl font-serif font-black tracking-tight mt-1 text-foreground">
                            {cfg.title}
                        </h1>
                        <p className="text-xs text-muted-foreground font-semibold mt-0.5">
                            {cfg.subtitle}
                        </p>
                    </div>
                </div>

                {(approvalStatus === 'rejected' || approvalStatus === 'suspended' || approvalStatus === 'correction_requested' || approvalStatus === 'needs_information') && rejectionReason && (
                    <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-4 text-sm text-red-900 dark:text-red-200">
                        <div className="font-bold mb-1">
                            {approvalStatus === 'rejected' ? 'Motif du refus :' : approvalStatus === 'suspended' ? 'Motif de la suspension :' : 'Message d\'Ahizan :'}
                        </div>
                        <div>{rejectionReason}</div>
                    </div>
                )}

                <div className="bg-card rounded-2xl md:rounded-[2.5rem] border border-border shadow-sm p-4 sm:p-10">
                    <CreateProductForm initialProduct={product} collectionTree={collectionTree} marketplaceSettings={marketplaceSettings} />
                </div>
            </div>
        );
    }

    return (
        <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="flex items-center gap-4">
                <Link href="/dashboard/products">
                    <Button variant="ghost" size="icon" className="rounded-full bg-muted/50 hover:bg-muted cursor-pointer">
                        <ChevronLeft className="w-5 h-5" />
                    </Button>
                </Link>
                <div>
                    <h1 className="text-3xl font-serif font-black tracking-tight text-foreground">Gestion de mon offre commerciale</h1>
                    <p className="text-sm text-muted-foreground">Configurez vos déclinaisons, prix, stocks et visuels pour cette référence Ahizan.</p>
                </div>
            </div>

            <div className="bg-card rounded-2xl md:rounded-[2.5rem] border border-border shadow-sm p-4 sm:p-10">
                <EditProductForm product={product} collectionTree={collectionTree} marketplaceSettings={marketplaceSettings} />
            </div>
        </div>
    );
}
