import React, { useEffect, useState } from 'react';
import { CategoryTreeSelector } from './category-tree-selector';

interface CategoryProposalBannerProps {
    productId?: string | number | null;
    collectionTree?: any[];
    currentSelectedIds?: string[];
    onResolved?: (action: 'CREATE_AND_APPROVE' | 'MAP_TO_EXISTING' | 'REJECT', collectionId?: string) => void;
}

export const CategoryProposalBanner: React.FC<CategoryProposalBannerProps> = ({
    productId,
    collectionTree = [],
    currentSelectedIds = [],
    onResolved,
}) => {
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [proposalName, setProposalName] = useState<string | null>(null);
    const [proposalStatus, setProposalStatus] = useState<string>('NONE');
    const [nameEdit, setNameEdit] = useState('');
    const [parentId, setParentId] = useState('');
    const [showParentTree, setShowParentTree] = useState(false);
    const [existingMatches, setExistingMatches] = useState<Array<{ id: string; name: string; parentName?: string | null; score: number }>>([]);

    const findCollectionName = (nodes: any[], targetId: string): string | null => {
        for (const n of nodes || []) {
            if (String(n.id) === String(targetId)) return n.name;
            if (Array.isArray(n.children)) {
                const found = findCollectionName(n.children, targetId);
                if (found) return found;
            }
        }
        return null;
    };

    useEffect(() => {
        if (!productId) return;
        let cancelled = false;
        setLoading(true);
        fetch('/admin-api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                query: `
                    query GetProductCategoryProposal($id: ID!) {
                        product(id: $id) {
                            id
                            customFields {
                                proposedCategoryName
                                proposedParentCollectionId
                                categoryProposalStatus
                            }
                        }
                    }
                `,
                variables: { id: String(productId) },
            }),
        })
            .then((r) => r.json())
            .then((json) => {
                if (cancelled) return;
                if (json.errors?.length) {
                    console.error('[CategoryProposalBanner] GraphQL error:', json.errors[0]?.message);
                    return;
                }
                const cf = json.data?.product?.customFields;
                if (cf?.proposedCategoryName) {
                    setProposalName(cf.proposedCategoryName);
                    setNameEdit(cf.proposedCategoryName);
                    setParentId(cf.proposedParentCollectionId ? String(cf.proposedParentCollectionId) : '');
                    setProposalStatus(cf.categoryProposalStatus || 'PENDING');
                } else {
                    setProposalName(null);
                    setProposalStatus('NONE');
                }
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [productId]);

    useEffect(() => {
        const q = (nameEdit || '').trim();
        if (!q || ['APPROVED', 'MAPPED', 'REJECTED'].includes(proposalStatus)) {
            setExistingMatches([]);
            return;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            fetch('/admin-api', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    query: `query SuggestCat($q: String!) { suggestCategoryMatches(query: $q) { id name parentName score } }`,
                    variables: { q },
                }),
            })
                .then((r) => r.json())
                .then((json) => {
                    if (!cancelled && json.data?.suggestCategoryMatches) {
                        setExistingMatches(json.data.suggestCategoryMatches.filter((m: any) => m.score >= 70));
                    }
                })
                .catch(() => {});
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [nameEdit, proposalStatus]);

    if (loading || !proposalName) return null;

    const handleResolve = async (action: 'CREATE_AND_APPROVE' | 'MAP_TO_EXISTING' | 'REJECT', overrideTargetId?: string) => {
        if (!productId) return;
        let rejectionReason: string | undefined;
        let targetCollectionId: string | undefined;

        if (action === 'MAP_TO_EXISTING') {
            targetCollectionId = overrideTargetId || (currentSelectedIds && currentSelectedIds.length > 0 ? currentSelectedIds[currentSelectedIds.length - 1] : undefined);
            if (!targetCollectionId) {
                alert('Cochez d’abord une ou plusieurs catégories dans l’arbre ci-dessous.');
                return;
            }
        }

        if (action === 'REJECT') {
            const promptRes = window.prompt(
                'Motif du refus de catégorie :',
                'Catégorie non conforme, veuillez choisir une catégorie existante.',
            );
            if (promptRes === null) return;
            rejectionReason = promptRes;
        }

        setBusy(true);
        try {
            const res = await fetch('/admin-api', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    query: `
                        mutation ResolveCategoryProposal(
                            $pid: ID!
                            $action: String!
                            $name: String
                            $parentId: ID
                            $targetId: ID
                            $reason: String
                        ) {
                            adminResolveCategoryProposal(
                                productId: $pid
                                action: $action
                                categoryName: $name
                                parentCollectionId: $parentId
                                targetCollectionId: $targetId
                                rejectionReason: $reason
                            ) {
                                success
                                collectionId
                            }
                        }
                    `,
                    variables: {
                        pid: String(productId),
                        action,
                        name: action === 'CREATE_AND_APPROVE' ? nameEdit : undefined,
                        parentId: action === 'CREATE_AND_APPROVE' ? (parentId || null) : undefined,
                        targetId: targetCollectionId,
                        reason: rejectionReason,
                    },
                }),
            });
            const json = await res.json();
            if (json.errors?.length) {
                alert(`Erreur : ${json.errors[0].message}`);
                return;
            }
            const result = json.data?.adminResolveCategoryProposal;
            const resolvedColId = result?.collectionId ? String(result.collectionId) : targetCollectionId;
            const nextStatus = action === 'CREATE_AND_APPROVE' ? 'APPROVED' : action === 'MAP_TO_EXISTING' ? 'MAPPED' : 'REJECTED';
            setProposalStatus(nextStatus);
            setShowParentTree(false);
            onResolved?.(action, resolvedColId);
        } catch (err: any) {
            alert(`Erreur : ${err?.message || 'inconnue'}`);
        } finally {
            setBusy(false);
        }
    };

    const parentName = parentId ? findCollectionName(collectionTree, parentId) : null;

    return (
        <div style={{ background: '#0f172a', border: '1px solid #f59e0b', borderRadius: '14px', padding: '16px', marginBottom: '14px', color: '#f8fafc' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px' }}>
                <div>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: '#fbbf24' }}>
                        📂 Proposition de catégorie par le vendeur
                    </div>
                    <div style={{ fontSize: '12px', color: '#cbd5e1', marginTop: '2px' }}>
                        Demandée : <strong style={{ color: '#ffffff' }}>« {proposalName} »</strong>
                    </div>
                </div>
                <span style={{ fontSize: '10px', fontWeight: 800, padding: '3px 10px', borderRadius: '999px', background: '#1e293b', color: '#fbbf24', border: '1px solid #f59e0b' }}>
                    {proposalStatus}
                </span>
            </div>

            {['APPROVED', 'MAPPED', 'REJECTED'].includes(proposalStatus) ? (
                <div style={{ fontSize: '12px', color: '#cbd5e1', background: '#1e293b', padding: '10px 12px', borderRadius: '8px', border: '1px solid #334155' }}>
                    {proposalStatus === 'APPROVED' && '✅ Proposition déjà approuvée et catégorie créée.'}
                    {proposalStatus === 'MAPPED' && '🔀 Proposition déjà reclassée vers une catégorie existante.'}
                    {proposalStatus === 'REJECTED' && '❌ Proposition refusée.'}
                </div>
            ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {existingMatches.length > 0 && (
                    <div style={{ background: '#451a03', border: '1px solid #f59e0b', borderRadius: '10px', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 800, color: '#fde68a' }}>
                            ⚠️ Cette catégorie existe déjà sur la plateforme :
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                            {existingMatches.map((m) => (
                                <button
                                    key={m.id}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleResolve('MAP_TO_EXISTING', m.id)}
                                    style={{ background: '#0284c7', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    ✓ Utiliser « {m.parentName ? `${m.parentName} › ` : ''}{m.name} » ({m.score}%)
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                <div style={{ background: '#1e293b', padding: '12px', borderRadius: '10px', border: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 800, color: '#4ade80', textTransform: 'uppercase' }}>
                            Créer cette nouvelle catégorie
                        </span>
                        <button
                            type="button"
                            onClick={() => setShowParentTree((v) => !v)}
                            style={{ background: '#0f172a', color: '#e2e8f0', border: '1px solid #475569', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                        >
                            {showParentTree ? 'Fermer l’arbre parente' : `Parente : ${parentName || 'Racine (modifier)'}`}
                        </button>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <input
                            type="text"
                            value={nameEdit}
                            onChange={(e) => setNameEdit(e.target.value)}
                            placeholder="Nom officiel de la catégorie"
                            style={{ flex: 1, minWidth: '200px', padding: '8px 10px', borderRadius: '8px', border: '1px solid #475569', background: '#0f172a', color: '#ffffff', fontSize: '12px', fontWeight: 600 }}
                        />
                        {(() => {
                            const hasExactMatch = existingMatches.some((m) => m.score === 100);
                            return (
                                <button
                                    type="button"
                                    disabled={busy || !nameEdit.trim() || hasExactMatch}
                                    title={hasExactMatch ? 'Cette catégorie existe déjà : cliquez sur Utiliser ci-dessus' : 'Créer une nouvelle catégorie'}
                                    onClick={() => handleResolve('CREATE_AND_APPROVE')}
                                    style={{ background: hasExactMatch ? '#475569' : '#dc2626', color: '#ffffff', border: 'none', padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: hasExactMatch ? 'not-allowed' : 'pointer', opacity: hasExactMatch ? 0.6 : 1 }}
                                >
                                    {busy ? '⏳...' : hasExactMatch ? 'Existe déjà (voir ci-dessus)' : '★ Créer & sélectionner'}
                                </button>
                            );
                        })()}
                        <button
                            type="button"
                            disabled={busy || currentSelectedIds.length === 0}
                            onClick={() => handleResolve('MAP_TO_EXISTING')}
                            title="Cochez une catégorie dans l'arbre ci-dessous puis cliquez ici"
                            style={{ background: '#0284c7', color: '#ffffff', border: 'none', padding: '8px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', opacity: currentSelectedIds.length === 0 ? 0.5 : 1 }}
                        >
                            Reclasser avec sélection ({currentSelectedIds.length})
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleResolve('REJECT')}
                            style={{ background: '#3f1d24', color: '#fca5a5', border: '1px solid #991b1b', padding: '8px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                        >
                            Refuser
                        </button>
                    </div>

                    {showParentTree && (
                        <div style={{ marginTop: '6px', background: '#ffffff', color: '#0f172a', borderRadius: '10px', padding: '8px' }}>
                            <CategoryTreeSelector
                                collectionTree={collectionTree}
                                selectedIds={parentId ? [parentId] : []}
                                onChangeSelectedIds={(nextIds) => {
                                    const picked = nextIds[nextIds.length - 1] || '';
                                    setParentId(picked);
                                }}
                            />
                        </div>
                    )}
                </div>
            </div>
            )}
        </div>
    );
};
