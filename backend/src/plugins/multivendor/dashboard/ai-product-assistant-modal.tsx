import React, { useState, useEffect } from 'react';
import { GET_COLLECTIONS, GET_CMS_COLLECTIONS_TREE } from './queries';
import {
  ahizanAi,
  ProductApprovalAnalysis,
  ProposedOfficialProduct,
  SuggestedOfficialImage,
  TechnicalSpec,
  OptionGroupSuggestion,
  VariantSuggestion,
} from './ahizan-ai-client';
import {
  CategoryTreeSelector,
  CollectionTreeNode,
  expandIdsWithAncestors,
} from './category-tree-selector';
import { CategoryProposalBanner } from './category-proposal-banner';

async function fetchGraphQL(query: string, variables?: any) {
  const res = await fetch('/admin-api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0].message);
  return json.data;
}

const GET_GLOBAL_OPTION_GROUPS = `
  query GetGlobalOptionGroups($collectionId: ID) {
    getGlobalOptionGroups(collectionId: $collectionId) {
      id
      code
      name
      options {
        id
        code
        name
      }
    }
  }
`;

export interface AIProductAssistantModalProps {
  productId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onApplySuggestions: (data: {
    title: string;
    shortDescription: string;
    description: string;
    seoTitle: string;
    seoDescription: string;
    collectionId?: string;
    collectionIds?: string[];
    selectedImages: SuggestedOfficialImage[];
    specs: TechnicalSpec[];
    facetValueIds?: string[];
    optionGroups?: OptionGroupSuggestion[];
    selectedVariants?: VariantSuggestion[];
    variantOptionUpdates?: Array<{ variantId: string; options: Array<{ groupName: string; valueName: string }> }>;
    isSpamRejection?: boolean;
    rejectionReason?: string;
    targetProductIdToRegraft?: string;
    targetVariantIdToMerge?: string;
  }) => void;
}

export function AIProductAssistantModal({
  productId,
  isOpen,
  onClose,
  onApplySuggestions,
}: AIProductAssistantModalProps) {
  if (!isOpen || !productId) return null;

  const [isLoading, setIsLoading] = useState(true);
  const [analysis, setAnalysis] = useState<ProductApprovalAnalysis | null>(null);
  const [proposal, setProposal] = useState<ProposedOfficialProduct | null>(null);
  const [customPromptInput, setCustomPromptInput] = useState('');
  const [isReanalyzing, setIsReanalyzing] = useState(false);

  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(new Set());
  const [primaryImageId, setPrimaryImageId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'general' | 'variants' | 'images'>('general');

  const [collectionTree, setCollectionTree] = useState<CollectionTreeNode[]>([]);
  const [selectedCollectionIds, setSelectedCollectionIds] = useState<string[]>([]);

  const [globalOptionGroups, setGlobalOptionGroups] = useState<Array<{ id: string; code: string; name: string; options: Array<{ id: string; code: string; name: string }> }>>([]);
  const [selectedOptionGroups, setSelectedOptionGroups] = useState<OptionGroupSuggestion[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupValuesText, setNewGroupValuesText] = useState('');

  // Editable option values per seller variant: { [variantId]: { [groupName]: valueName } }
  const [variantOptionEdits, setVariantOptionEdits] = useState<Record<string, Record<string, string>>>({});

  // Target product preview & search for re-grafting
  const [regraftTargetProduct, setRegraftTargetProduct] = useState<any>(null);
  const [selectedTargetVariantId, setSelectedTargetVariantId] = useState<string | null>(null);
  const [showRegraftPicker, setShowRegraftPicker] = useState(false);
  const [regraftSearchQuery, setRegraftSearchQuery] = useState('');
  const [regraftSearchResults, setRegraftSearchResults] = useState<any[]>([]);
  const [isSearchingRegraft, setIsSearchingRegraft] = useState(false);
  const [isAnalyzingRegraftTarget, setIsAnalyzingRegraftTarget] = useState(false);

  const [descViewMode, setDescViewMode] = useState<'preview' | 'html'>('preview');
  const [regeneratingField, setRegeneratingField] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load collections tree & platform Option Groups
  useEffect(() => {
    fetchGraphQL(GET_CMS_COLLECTIONS_TREE)
      .then(res => {
        if (res?.cmsCollectionsTree && res.cmsCollectionsTree.length > 0) {
          setCollectionTree(res.cmsCollectionsTree);
          return null;
        }
        return fetchGraphQL(GET_COLLECTIONS, { options: { take: 200 } });
      })
      .then(res2 => {
        if (res2?.collections?.items) {
          setCollectionTree(
            res2.collections.items.map((it: any) => ({ id: it.id, name: it.name, slug: it.slug }))
          );
        }
      })
      .catch(e => console.warn('Failed to load collections tree in AI modal', e));

    fetchGraphQL(GET_GLOBAL_OPTION_GROUPS)
      .then(res => {
        if (res?.getGlobalOptionGroups) {
          setGlobalOptionGroups(res.getGlobalOptionGroups);
        }
      })
      .catch(e => console.warn('Failed to load global option groups', e));
  }, []);

  const findCollectionByName = (nodes: CollectionTreeNode[], name: string): CollectionTreeNode | null => {
    const q = name.toLowerCase().trim();
    for (const node of nodes) {
      if (node.name.toLowerCase().includes(q) || q.includes(node.name.toLowerCase())) {
        return node;
      }
      if (node.children && node.children.length > 0) {
        const found = findCollectionByName(node.children, name);
        if (found) return found;
      }
    }
    return null;
  };

  // Auto-expand collectionIds with parent collections once tree is loaded
  useEffect(() => {
    if (proposal && collectionTree.length > 0) {
      const baseIds = (proposal.collectionIds && proposal.collectionIds.length > 0)
        ? proposal.collectionIds
        : (proposal.collectionId ? [proposal.collectionId] : []);

      let resolvedIds = baseIds.filter(id => String(id) !== '1');
      if (resolvedIds.length === 0 && proposal.categoryName && proposal.categoryName !== '__root_collection__') {
        const match = findCollectionByName(collectionTree, proposal.categoryName);
        if (match) resolvedIds = [match.id];
      }

      if (resolvedIds.length > 0 && selectedCollectionIds.length === 0) {
        setSelectedCollectionIds(expandIdsWithAncestors(collectionTree, resolvedIds));
      }
    }
  }, [collectionTree, proposal?.collectionId, proposal?.categoryName]);

  const applyProposalToState = (prop: ProposedOfficialProduct) => {
    setProposal({ ...prop });

    const baseIds = (prop.collectionIds && prop.collectionIds.length > 0)
      ? prop.collectionIds
      : (prop.collectionId ? [prop.collectionId] : []);
    const cleanIds = baseIds.filter(id => String(id) !== '1');
    if (cleanIds.length > 0) {
      setSelectedCollectionIds(
        collectionTree.length > 0 ? expandIdsWithAncestors(collectionTree, cleanIds) : cleanIds
      );
    } else if (prop.categoryName && collectionTree.length > 0) {
      const match = findCollectionByName(collectionTree, prop.categoryName);
      if (match) {
        setSelectedCollectionIds(expandIdsWithAncestors(collectionTree, [match.id]));
      }
    }

    if (Array.isArray(prop.optionGroups)) {
      setSelectedOptionGroups(prop.optionGroups);
    } else {
      setSelectedOptionGroups([]);
    }

    if (Array.isArray(prop.suggestedOfficialImages)) {
      const initialSelected = new Set(prop.suggestedOfficialImages.map(img => img.id));
      setSelectedImageIds(initialSelected);
      const primary = prop.suggestedOfficialImages.find(img => img.isPrimary) || prop.suggestedOfficialImages[0];
      if (primary) setPrimaryImageId(primary.id);
    }
  };

  // Run AI analysis on open
  useEffect(() => {
    if (!productId || !isOpen) return;
    let isMounted = true;
    setIsLoading(true);
    setError(null);
    setSelectedCollectionIds([]);

    ahizanAi
      .analyzeProductApproval(productId)
      .then(res => {
        if (!isMounted) return;
        setAnalysis(res);

        // Initialize editable options per seller variant (including AI-suggested new variant options)
        const initialEdits: Record<string, Record<string, string>> = {};
        for (const sv of res.sellerVariants || []) {
          const map: Record<string, string> = {};
          for (const opt of sv.options || []) {
            if (opt.groupName && opt.value) {
              map[opt.groupName] = opt.value;
            }
          }
          if (Object.keys(map).length === 0 && res.duplicateMatch?.suggestedNewVariantOptions?.length) {
            for (const sug of res.duplicateMatch.suggestedNewVariantOptions) {
              if (sug.groupName && sug.valueName) {
                map[sug.groupName] = sug.valueName;
              }
            }
          }
          initialEdits[sv.id] = map;
        }
        setVariantOptionEdits(initialEdits);
        setSelectedTargetVariantId(
          res.duplicateMatch?.matchType === 'EXACT_VARIANT' && res.duplicateMatch?.targetVariantId
            ? String(res.duplicateMatch.targetVariantId)
            : null
        );

        // Fetch full target product details from Admin API if duplicate detected
        if (res.duplicateMatch?.found && res.duplicateMatch.targetProductId) {
          fetchGraphQL(
            `query GetRegraftTarget($id: ID!) {
              product(id: $id) {
                id
                name
                featuredAsset { id preview }
                collections { id name }
                optionGroups {
                  id
                  name
                  options { id name }
                }
                variants {
                  id
                  name
                  price
                  featuredAsset { preview }
                  options { name group { name } }
                }
              }
            }`,
            { id: res.duplicateMatch.targetProductId }
          )
            .then(data => {
              if (isMounted && data?.product) setRegraftTargetProduct(data.product);
            })
            .catch(() => null);
        } else {
          setRegraftTargetProduct(null);
        }

        if (res.proposedOfficialProduct) {
          applyProposalToState(res.proposedOfficialProduct);
        }
      })
      .catch(err => {
        if (!isMounted) return;
        console.error('Error fetching AI analysis:', err);
        setError(err.message || 'Impossible de contacter le service Ahizan AI');
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [productId, isOpen]);

  const handleCustomRegenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPromptInput.trim()) return;
    setIsReanalyzing(true);
    try {
      const res = await ahizanAi.products.analyze(productId, {
        forcedMode: 'CUSTOM',
        customQuery: customPromptInput.trim(),
      });
      setAnalysis(res);
      if (res.proposedOfficialProduct) {
        applyProposalToState(res.proposedOfficialProduct);
      }
    } catch (err: any) {
      alert(`Erreur : ${err.message}`);
    } finally {
      setIsReanalyzing(false);
    }
  };

  const handleRegenerate = async (fieldName: string) => {
    if (!proposal) return;
    setRegeneratingField(fieldName);
    try {
      const updated = await ahizanAi.regenerateField(productId, fieldName, proposal);
      setProposal(prev => {
        if (!prev) return null;
        const next = { ...prev, ...updated };
        if (fieldName === 'images' && Array.isArray(updated.suggestedOfficialImages)) {
          setSelectedImageIds(new Set(updated.suggestedOfficialImages.map(img => img.id)));
          if (!primaryImageId && updated.suggestedOfficialImages.length > 0) {
            setPrimaryImageId(updated.suggestedOfficialImages[0].id);
          }
        }
        return next;
      });
    } catch (err: any) {
      alert(`Erreur régénération : ${err.message}`);
    } finally {
      setRegeneratingField(null);
    }
  };

  const toggleExistingOptionGroup = (grp: { id: string; name: string; options: Array<{ name: string }> }) => {
    setSelectedOptionGroups(prev => {
      const exists = prev.some(g => g.name.toLowerCase() === grp.name.toLowerCase());
      if (exists) {
        return prev.filter(g => g.name.toLowerCase() !== grp.name.toLowerCase());
      }
      return [
        ...prev,
        {
          name: grp.name,
          existingGroupId: grp.id,
          isNewGroup: false,
          values: (grp.options || []).slice(0, 6).map(o => o.name),
        },
      ];
    });
  };

  const toggleOptionValueInGroup = (groupName: string, valName: string) => {
    setSelectedOptionGroups(prev =>
      prev.map(g => {
        if (g.name.toLowerCase() !== groupName.toLowerCase()) return g;
        const has = g.values.includes(valName);
        return {
          ...g,
          values: has ? g.values.filter(v => v !== valName) : [...g.values, valName],
        };
      })
    );
  };

  const handleAddCustomOptionGroup = () => {
    const name = newGroupName.trim();
    const values = newGroupValuesText
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (!name || values.length === 0) return;
    setSelectedOptionGroups(prev => [
      ...prev.filter(g => g.name.toLowerCase() !== name.toLowerCase()),
      { name, values, isNewGroup: true },
    ]);
    setNewGroupName('');
    setNewGroupValuesText('');
  };

  const toggleImageSelection = (imgId: string) => {
    setSelectedImageIds(prev => {
      const next = new Set(prev);
      if (next.has(imgId)) next.delete(imgId);
      else next.add(imgId);
      return next;
    });
  };

  const setAsPrimaryImage = (imgId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setPrimaryImageId(imgId);
    setSelectedImageIds(prev => new Set(prev).add(imgId));
  };

  const handleSearchRegraftProducts = async (term: string) => {
    setRegraftSearchQuery(term);
    setIsSearchingRegraft(true);
    try {
      const data = await fetchGraphQL(
        `query SearchOfficial($term: String, $take: Int) {
          searchOfficialProducts(term: $term, take: $take) {
            items {
              id
              name
              featuredAsset { id preview }
              collections { id name }
              variants { id name price featuredAsset { preview } options { name group { name } } }
            }
          }
        }`,
        { term: term.trim() || undefined, take: 12 }
      );
      setRegraftSearchResults(
        (data?.searchOfficialProducts?.items || []).filter((p: any) => String(p.id) !== String(productId))
      );
    } catch {
      setRegraftSearchResults([]);
    } finally {
      setIsSearchingRegraft(false);
    }
  };

  const handleSelectManualRegraftTarget = async (p: any) => {
    setRegraftTargetProduct(p);
    setShowRegraftPicker(false);
    setSelectedTargetVariantId(null);
    setIsAnalyzingRegraftTarget(true);

    try {
      const data = await fetchGraphQL(
        `query GetRegraftTarget($id: ID!) {
          product(id: $id) {
            id
            name
            featuredAsset { id preview }
            collections { id name }
            optionGroups {
              id
              name
              options { id name }
            }
            variants {
              id
              name
              price
              featuredAsset { preview }
              options { name group { name } }
            }
          }
        }`,
        { id: p.id }
      );
      const fullTarget = data?.product || p;
      setRegraftTargetProduct(fullTarget);

      const targetGroups: any[] = fullTarget.optionGroups || [];
      const groupsSummary = targetGroups.length > 0
        ? targetGroups.map((g: any) => `${g.name}: [${(g.options || []).map((o: any) => o.name).join(', ')}]`).join(' ; ')
        : 'aucun groupe défini';
      const variantsSummary = (fullTarget.variants || []).length > 0
        ? fullTarget.variants.map((v: any) => `#${v.id} "${v.name}"`).slice(0, 15).join(', ')
        : 'aucune variante';

      // Ask AI to compare seller's product against this specific chosen target product
      try {
        const res = await ahizanAi.products.analyze(productId, {
          forcedMode: 'CUSTOM',
          customQuery: `L'administrateur souhaite re-greffer ce produit vendeur sur la fiche officielle #${fullTarget.id} ("${fullTarget.name}"). Groupes d'options de la cible : ${groupsSummary}. Variantes existantes de la cible : ${variantsSummary}. Détermine si le produit vendeur correspond à une variante existante (EXACT_VARIANT + matchedTargetVariantId) ou à une nouvelle variante (NEW_VARIANT + suggestedNewVariantOptions avec des valeurs courtes d'options comme Couleur/Taille/Pointure/Capacité, jamais le titre complet).`,
        });

        setAnalysis((prev: any) => {
          const next = prev ? { ...prev } : res;
          if (res?.duplicateMatch) {
            next.duplicateMatch = {
              ...res.duplicateMatch,
              found: true,
              targetProductId: String(fullTarget.id),
              targetProductName: fullTarget.name,
            };
          }
          return next;
        });

        if (res?.duplicateMatch?.matchType === 'EXACT_VARIANT' && res?.duplicateMatch?.targetVariantId) {
          setSelectedTargetVariantId(String(res.duplicateMatch.targetVariantId));
        }

        // Pre-fill variantOptionEdits from AI suggestions or target product option groups
        const suggestedOpts: Array<{ groupName: string; valueName: string }> =
          res?.duplicateMatch?.suggestedNewVariantOptions?.length
            ? res.duplicateMatch.suggestedNewVariantOptions
            : Object.entries(res?.proposedOfficialProduct?.variantsMatrix?.[0]?.optionValues || {}).map(
                ([groupName, valueName]) => ({ groupName, valueName: String(valueName) })
              );

        setVariantOptionEdits((prev) => {
          const next = { ...prev };
          const sellerVars = res?.sellerVariants || analysis?.sellerVariants || [];
          for (const sv of sellerVars) {
            const currentMap = { ...(next[sv.id] || {}) };
            for (const sug of suggestedOpts) {
              if (sug.groupName && sug.valueName && !currentMap[sug.groupName]) {
                currentMap[sug.groupName] = sug.valueName;
              }
            }
            for (const tg of targetGroups) {
              if (tg.name && !(tg.name in currentMap)) {
                currentMap[tg.name] = '';
              }
            }
            next[sv.id] = currentMap;
          }
          return next;
        });
      } catch {
        // Fallback if AI call fails: still expose target option groups in variantOptionEdits
        setVariantOptionEdits((prev) => {
          const next = { ...prev };
          for (const sv of analysis?.sellerVariants || []) {
            const currentMap = { ...(next[sv.id] || {}) };
            for (const tg of targetGroups) {
              if (tg.name && !(tg.name in currentMap)) {
                currentMap[tg.name] = '';
              }
            }
            next[sv.id] = currentMap;
          }
          return next;
        });
      }
    } finally {
      setIsAnalyzingRegraftTarget(false);
    }
  };

  const handleApply = async (overrideRegraft: boolean = false) => {
    if (!proposal) return;
    if (!overrideRegraft && selectedCollectionIds.length === 0) {
      alert('Veuillez sélectionner au moins une catégorie/collection avant de valider.');
      setActiveTab('general');
      return;
    }

    const selectedImages = (proposal.suggestedOfficialImages || [])
      .filter(img => selectedImageIds.has(img.id))
      .map(img => ({
        ...img,
        isPrimary: img.id === primaryImageId || img.isPrimary,
      }));

    const cleanOptionGroups = selectedOptionGroups
      .filter(g => g.name.trim() && g.values.length > 0)
      .map(g => ({ name: g.name.trim(), values: g.values }));

    const variantOptionUpdates = Object.entries(variantOptionEdits)
      .map(([variantId, optMap]) => ({
        variantId,
        options: Object.entries(optMap)
          .filter(([g, v]) => g.trim() && v.trim())
          .map(([groupName, valueName]) => ({ groupName: groupName.trim(), valueName: valueName.trim() })),
      }))
      .filter(item => item.options.length > 0);

    const targetRegraftId = overrideRegraft
      ? (regraftTargetProduct?.id || analysis?.duplicateMatch?.targetProductId)
      : undefined;

    setIsSaving(true);
    try {
      await onApplySuggestions({
        title: proposal.name,
        shortDescription: proposal.shortDescription,
        description: proposal.description || '',
        seoTitle: proposal.seoTitle,
        seoDescription: proposal.seoDescription,
        collectionId: selectedCollectionIds[0],
        collectionIds: selectedCollectionIds,
        selectedImages,
        specs: proposal.technicalSpecs || [],
        optionGroups: cleanOptionGroups.length > 0 ? cleanOptionGroups : undefined,
        variantOptionUpdates: variantOptionUpdates.length > 0 ? variantOptionUpdates : undefined,
        isSpamRejection: false,
        rejectionReason: undefined,
        targetProductIdToRegraft: targetRegraftId ? String(targetRegraftId) : undefined,
        targetVariantIdToMerge: overrideRegraft && selectedTargetVariantId ? String(selectedTargetVariantId) : undefined,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleReject = async () => {
    if (!proposal) return;
    const reason = prompt(
      'Motif de refus à notifier au vendeur :',
      proposal.rejectionSuggestedMessage || 'Produit non conforme aux critères du catalogue officiel.'
    );
    if (reason === null) return;
    setIsSaving(true);
    try {
      await onApplySuggestions({
        title: proposal.name,
        shortDescription: proposal.shortDescription,
        description: proposal.description || '',
        seoTitle: proposal.seoTitle,
        seoDescription: proposal.seoDescription,
        collectionId: selectedCollectionIds[0],
        selectedImages: [],
        specs: [],
        isSpamRejection: true,
        rejectionReason: reason.trim() || 'Non conforme',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 10000,
      background: 'rgba(15, 23, 42, 0.72)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>
      <div style={{
        background: '#f8fafc',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '1080px',
        maxHeight: '92vh',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '0 20px 45px rgba(0, 0, 0, 0.3)',
        overflow: 'hidden',
        border: '1px solid #cbd5e1',
      }}>
        {/* Header simple */}
        <div style={{
          padding: '16px 22px',
          background: '#0f172a',
          color: '#ffffff',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>
              Assistant IA — Validation Produit #{productId}
            </h3>
            <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#94a3b8' }}>
              Vérifiez les infos, les catégories, les variantes du vendeur et les Option Groups avant de valider.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.12)',
              border: 'none',
              color: '#ffffff',
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '16px',
            }}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {isLoading && (
            <div style={{ padding: '48px 20px', textAlign: 'center', color: '#475569' }}>
              <div style={{ fontSize: '15px', fontWeight: 700 }}>Analyse en cours...</div>
              <div style={{ fontSize: '12px', marginTop: '4px' }}>
                Lecture des photos, recherche de produits existants et sélection des catégories.
              </div>
            </div>
          )}

          {error && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '14px', color: '#991b1b', fontSize: '13px' }}>
              <strong>Service IA indisponible :</strong> {error}
            </div>
          )}

          {!isLoading && proposal && (
            <>
              {/* Alerte Crédit / Erreur IA */}
              {analysis?.aiStatus && analysis.aiStatus !== 'OK' && (
                <div style={{
                  background: analysis.aiStatus === 'NO_CREDITS' ? '#fef2f2' : '#fffbeb',
                  border: analysis.aiStatus === 'NO_CREDITS' ? '1px solid #fca5a5' : '1px solid #fde68a',
                  color: analysis.aiStatus === 'NO_CREDITS' ? '#991b1b' : '#92400e',
                  borderRadius: '10px',
                  padding: '12px 16px',
                  fontSize: '13px',
                }}>
                  <strong>
                    {analysis.aiStatus === 'NO_CREDITS' ? '⚠️ Plus de crédit IA : ' : '⚠️ Erreur IA : '}
                  </strong>
                  {analysis.aiErrorMessage || 'Le moteur IA n\'a pas répondu. Vous pouvez tout de même modifier et valider manuellement ci-dessous.'}
                </div>
              )}

              {/* Carte Re-greffage : Produit existant détecté OU choisi manuellement */}
              {(regraftTargetProduct || analysis?.duplicateMatch?.found || showRegraftPicker) && (
                <div style={{
                  background: '#f0fdf4',
                  border: '1px solid #86efac',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  display: 'grid',
                  gap: '12px',
                }}>
                  {(regraftTargetProduct || analysis?.duplicateMatch?.found) && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: '240px' }}>
                        {(regraftTargetProduct?.featuredAsset?.preview || analysis?.duplicateMatch?.targetProductImage) ? (
                          <img
                            src={regraftTargetProduct?.featuredAsset?.preview || analysis?.duplicateMatch?.targetProductImage}
                            alt={regraftTargetProduct?.name || analysis?.duplicateMatch?.targetProductName || ''}
                            style={{ width: '72px', height: '72px', borderRadius: '8px', objectFit: 'cover', border: '1px solid #bbf7d0', background: '#fff' }}
                          />
                        ) : (
                          <div style={{ width: '72px', height: '72px', borderRadius: '8px', background: '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', color: '#166534', fontWeight: 700 }}>
                            Sans photo
                          </div>
                        )}
                        <div>
                          <div style={{ fontSize: '11px', fontWeight: 800, color: '#166534', textTransform: 'uppercase' }}>
                            Produit Officiel Cible pour Re-greffage
                          </div>
                          <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                            {regraftTargetProduct?.name || analysis?.duplicateMatch?.targetProductName || `Fiche #${analysis?.duplicateMatch?.targetProductId}`}
                          </div>
                          <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                            ID #{regraftTargetProduct?.id || analysis?.duplicateMatch?.targetProductId}
                            {` • ${(regraftTargetProduct?.variants?.length ?? analysis?.duplicateMatch?.targetProductVariantsCount ?? 0)} variante(s)`}
                            {(regraftTargetProduct?.collections?.filter((c: any) => c.name !== '__root_collection__').map((c: any) => c.name).join(', ') ||
                              analysis?.duplicateMatch?.targetProductCollections?.join(', '))
                              ? ` • ${regraftTargetProduct?.collections?.filter((c: any) => c.name !== '__root_collection__').map((c: any) => c.name).join(', ') || analysis?.duplicateMatch?.targetProductCollections?.join(', ')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRegraftPicker(prev => !prev);
                            if (!showRegraftPicker && regraftSearchResults.length === 0) {
                              handleSearchRegraftProducts('');
                            }
                          }}
                          style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                        >
                          Choisir un autre produit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApply(true)}
                          disabled={isSaving}
                          style={{ padding: '9px 14px', borderRadius: '8px', border: 'none', background: '#0284c7', color: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          {selectedTargetVariantId ? 'Fusionner sur cette variante' : 'Ajouter comme nouvelle variante'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Liste des variantes existantes du produit cible pour choisir : Nouvelle variante OU Fusion */}
                  {regraftTargetProduct && (
                    <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '10px', display: 'grid', gap: '8px' }}>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <span>
                          {analysis?.duplicateMatch?.matchType === 'NEW_VARIANT'
                            ? '✨ L\'IA suggère d\'ajouter ce produit comme nouvelle variante sous cette fiche :'
                            : 'Choisissez comment rattacher ce produit :'}
                        </span>
                        {isAnalyzingRegraftTarget && (
                          <span style={{ fontSize: '11px', fontWeight: 700, color: '#0284c7' }}>
                            🤖 Comparaison IA avec cette fiche en cours...
                          </span>
                        )}
                      </div>
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 10px', borderRadius: '6px', background: !selectedTargetVariantId ? '#eff6ff' : '#f8fafc', border: !selectedTargetVariantId ? '1px solid #3b82f6' : '1px solid #e2e8f0', cursor: 'pointer', fontSize: '12px' }}>
                        <input
                          type="radio"
                          name="aiRegraftMode"
                          checked={!selectedTargetVariantId}
                          onChange={() => setSelectedTargetVariantId(null)}
                          style={{ marginTop: '3px' }}
                        />
                        <div style={{ flex: 1 }}>
                          <div>
                            <strong>Créer une nouvelle variante</strong> sous « {regraftTargetProduct.name} »
                          </div>
                          {analysis?.duplicateMatch?.suggestedNewVariantOptions?.length ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                              {analysis.duplicateMatch.suggestedNewVariantOptions.map((o, idx) => {
                                const targetGroups: any[] = regraftTargetProduct.optionGroups || [];
                                const groupOnTarget = targetGroups.find(g => g.name.toLowerCase() === o.groupName.toLowerCase());
                                const groupOnPlatform = globalOptionGroups.find(g => g.name.toLowerCase() === o.groupName.toLowerCase());
                                const valueOnTarget = groupOnTarget?.options?.some((opt: any) => opt.name.toLowerCase() === o.valueName.toLowerCase());
                                const valueOnPlatform = groupOnPlatform?.options?.some((opt: any) => opt.name.toLowerCase() === o.valueName.toLowerCase());

                                let actionBadge = 'Option existante';
                                let badgeBg = '#dcfce7';
                                let badgeColor = '#166534';

                                if (!groupOnPlatform) {
                                  actionBadge = `+ Nouveau groupe "${o.groupName}" + valeur "${o.valueName}" à créer`;
                                  badgeBg = '#fef3c7';
                                  badgeColor = '#92400e';
                                } else if (!groupOnTarget) {
                                  actionBadge = `+ Ajouter groupe "${o.groupName}" à cette fiche → "${o.valueName}"`;
                                  badgeBg = '#e0f2fe';
                                  badgeColor = '#075985';
                                } else if (!valueOnTarget && !valueOnPlatform) {
                                  actionBadge = `Groupe "${o.groupName}" → + Nouvelle valeur "${o.valueName}" à créer`;
                                  badgeBg = '#fef3c7';
                                  badgeColor = '#92400e';
                                } else if (!valueOnTarget) {
                                  actionBadge = `Groupe "${o.groupName}" → ajouter valeur "${o.valueName}"`;
                                  badgeBg = '#e0f2fe';
                                  badgeColor = '#075985';
                                }

                                return (
                                  <span key={idx} style={{ background: badgeBg, color: badgeColor, padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700 }}>
                                    {actionBadge}
                                  </span>
                                );
                              })}
                            </div>
                          ) : null}

                          {/* Editable option fields for the new variant(s) so long seller titles never remain as variant names */}
                          {!selectedTargetVariantId && (analysis?.sellerVariants || []).length > 0 && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #cbd5e1', display: 'grid', gap: '6px' }}
                            >
                              <div style={{ fontSize: '11px', fontWeight: 700, color: '#334155' }}>
                                Options de la nouvelle déclinaison (ex: Couleur, Pointure) :
                              </div>
                              {(analysis?.sellerVariants || []).map((sv: any) => {
                                const svEdits = variantOptionEdits[sv.id] || {};
                                const targetGroupNames = (regraftTargetProduct.optionGroups || []).map((g: any) => g.name);
                                const allGroupNames = Array.from(new Set([...targetGroupNames, ...Object.keys(svEdits)]));
                                return (
                                  <div key={sv.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                                    <span style={{ fontSize: '11px', color: '#0f172a', fontWeight: 700, background: '#dcfce7', padding: '2px 7px', borderRadius: '6px' }}>
                                      {sv.name ? `${sv.name} • ` : `#${sv.id} • `}{Math.round(sv.price || 0).toLocaleString('fr-FR')} FCFA (Stock: {sv.stockOnHand ?? 0})
                                    </span>
                                    {allGroupNames.length === 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const gName = window.prompt('Nom du groupe d\'options (ex: Couleur, Taille, Pointure) :', 'Couleur');
                                          if (!gName?.trim()) return;
                                          setVariantOptionEdits((prev) => ({
                                            ...prev,
                                            [sv.id]: { ...(prev[sv.id] || {}), [gName.trim()]: '' },
                                          }));
                                        }}
                                        style={{ padding: '4px 8px', borderRadius: '6px', border: '1px dashed #94a3b8', background: '#fff', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                                      >
                                        + Définir une option (Couleur / Taille...)
                                      </button>
                                    ) : (
                                      allGroupNames.map((gName) => {
                                        const targetGrp = (regraftTargetProduct.optionGroups || []).find((g: any) => g.name.toLowerCase() === gName.toLowerCase());
                                        const globalGrp = globalOptionGroups.find((g: any) => g.name.toLowerCase() === gName.toLowerCase());
                                        const choices = Array.from(new Set([
                                          ...((targetGrp?.options || []).map((o: any) => o.name)),
                                          ...((globalGrp?.options || []).map((o: any) => o.name)),
                                        ]));
                                        const listId = `regraft-opt-${sv.id}-${gName.replace(/[^a-z0-9]/gi, '_')}`;
                                        return (
                                          <div key={gName} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569' }}>{gName} :</span>
                                            <input
                                              type="text"
                                              list={listId}
                                              placeholder={`Valeur ${gName}...`}
                                              value={svEdits[gName] ?? ''}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                setVariantOptionEdits((prev) => ({
                                                  ...prev,
                                                  [sv.id]: { ...(prev[sv.id] || {}), [gName]: val },
                                                }));
                                              }}
                                              style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #94a3b8', background: '#fff', fontSize: '11px', width: '125px' }}
                                            />
                                            <datalist id={listId}>
                                              {choices.map((c: string) => (
                                                <option key={c} value={c} />
                                              ))}
                                            </datalist>
                                          </div>
                                        );
                                      })
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </label>

                      {regraftTargetProduct.variants && regraftTargetProduct.variants.length > 0 && (
                        <div style={{ display: 'grid', gap: '4px', maxHeight: '150px', overflowY: 'auto' }}>
                          <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b' }}>
                            Ou fusionner avec une variante déjà existante :
                          </div>
                          {regraftTargetProduct.variants.map((tv: any) => {
                            const isPicked = String(selectedTargetVariantId) === String(tv.id);
                            return (
                              <label
                                key={tv.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  background: isPicked ? '#eff6ff' : '#ffffff',
                                  border: isPicked ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                                  cursor: 'pointer',
                                  fontSize: '12px',
                                }}
                              >
                                <input
                                  type="radio"
                                  name="aiRegraftMode"
                                  checked={isPicked}
                                  onChange={() => setSelectedTargetVariantId(String(tv.id))}
                                />
                                {tv.featuredAsset?.preview && (
                                  <img src={tv.featuredAsset.preview} alt="" style={{ width: '28px', height: '28px', borderRadius: '4px', objectFit: 'cover' }} />
                                )}
                                <span style={{ flex: 1, fontWeight: 600, color: '#0f172a' }}>{tv.name}</span>
                                <span style={{ fontSize: '11px', color: '#475569' }}>
                                  {Math.round(tv.price || 0).toLocaleString('fr-FR')} FCFA
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {showRegraftPicker && (
                    <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '10px', display: 'grid', gap: '8px' }}>
                      <input
                        type="text"
                        placeholder="Rechercher un produit officiel par nom..."
                        value={regraftSearchQuery}
                        onChange={e => handleSearchRegraftProducts(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', boxSizing: 'border-box' }}
                      />
                      <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'grid', gap: '6px' }}>
                        {isSearchingRegraft ? (
                          <div style={{ fontSize: '12px', color: '#64748b', padding: '8px' }}>Recherche...</div>
                        ) : regraftSearchResults.length === 0 ? (
                          <div style={{ fontSize: '12px', color: '#64748b', padding: '8px' }}>Aucun produit officiel trouvé.</div>
                        ) : (
                          regraftSearchResults.map((p: any) => (
                            <div
                              key={p.id}
                              onClick={() => handleSelectManualRegraftTarget(p)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px',
                                padding: '6px 8px',
                                borderRadius: '6px',
                                border: String(regraftTargetProduct?.id) === String(p.id) ? '2px solid #0284c7' : '1px solid #e2e8f0',
                                cursor: 'pointer',
                                background: '#f8fafc',
                              }}
                            >
                              {p.featuredAsset?.preview ? (
                                <img src={p.featuredAsset.preview} alt="" style={{ width: '40px', height: '40px', borderRadius: '6px', objectFit: 'cover', background: '#fff' }} />
                              ) : (
                                <div style={{ width: '40px', height: '40px', borderRadius: '6px', background: '#e2e8f0' }} />
                              )}
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>{p.name}</div>
                                <div style={{ fontSize: '11px', color: '#64748b' }}>
                                  #{p.id} • {p.variants?.length || 0} variante(s)
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!regraftTargetProduct && !analysis?.duplicateMatch?.found && !showRegraftPicker && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowRegraftPicker(true);
                      handleSearchRegraftProducts('');
                    }}
                    style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Re-greffer manuellement sur un produit existant...
                  </button>
                </div>
              )}

              {/* Champ rapide pour relancer l'IA si besoin */}
              <form onSubmit={handleCustomRegenerate} style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="text"
                  placeholder="Préciser le vrai produit à l'IA si elle s'est trompée (ex: Samsung Galaxy A15 128Go)..."
                  value={customPromptInput}
                  onChange={e => setCustomPromptInput(e.target.value)}
                  style={{ flex: 1, padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#ffffff' }}
                />
                <button
                  type="submit"
                  disabled={isReanalyzing || !customPromptInput.trim()}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#0f172a',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {isReanalyzing ? 'Analyse...' : 'Relancer l\'IA'}
                </button>
              </form>

              {/* 3 Onglets simples */}
              <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', gap: '6px' }}>
                {[
                  { id: 'general', label: '1. Fiche & Catégories' },
                  { id: 'variants', label: `2. Variantes Vendeur (${analysis?.sellerVariants?.length || 0}) & Option Groups` },
                  { id: 'images', label: `3. Photos (${proposal.suggestedOfficialImages?.length || 0})` },
                ].map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as any)}
                    style={{
                      padding: '10px 16px',
                      border: 'none',
                      borderBottom: activeTab === tab.id ? '2px solid #0f172a' : '2px solid transparent',
                      background: activeTab === tab.id ? '#ffffff' : 'transparent',
                      color: activeTab === tab.id ? '#0f172a' : '#64748b',
                      fontSize: '13px',
                      fontWeight: 700,
                      borderRadius: '8px 8px 0 0',
                      cursor: 'pointer',
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* TAB 1 : FICHE & CATÉGORIES */}
              {activeTab === 'general' && (
                <div style={{ display: 'grid', gap: '14px' }}>
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                        Nom officiel du produit
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRegenerate('title')}
                        disabled={regeneratingField === 'title'}
                        style={{ fontSize: '11px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}
                      >
                        {regeneratingField === 'title' ? '...' : 'Régénérer'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={proposal.name}
                      onChange={e => setProposal({ ...proposal, name: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: 600, boxSizing: 'border-box' }}
                    />
                  </div>

                  {/* Proposition de catégorie par le vendeur (si présente) */}
                  <CategoryProposalBanner
                    productId={productId}
                    collectionTree={collectionTree}
                    currentSelectedIds={selectedCollectionIds}
                    onResolved={async (action, colId) => {
                      if (action === 'CREATE_AND_APPROVE' && colId) {
                        const res = await fetchGraphQL(GET_CMS_COLLECTIONS_TREE).catch(() => null);
                        const freshTree = res?.cmsCollectionsTree?.length ? res.cmsCollectionsTree : collectionTree;
                        if (res?.cmsCollectionsTree?.length) setCollectionTree(res.cmsCollectionsTree);
                        const expanded = expandIdsWithAncestors(freshTree, [colId]);
                        setSelectedCollectionIds(expanded);
                        setProposal(prev => prev ? { ...prev, collectionId: colId, collectionIds: expanded } : null);
                      } else if (action === 'MAP_TO_EXISTING' && colId) {
                        const expanded = expandIdsWithAncestors(collectionTree, [colId]);
                        setSelectedCollectionIds(expanded);
                        setProposal(prev => prev ? { ...prev, collectionId: colId, collectionIds: expanded } : null);
                      }
                    }}
                  />

                  {/* Arbre des catégories avec coche automatique des parents */}
                  <CategoryTreeSelector
                    collectionTree={collectionTree}
                    selectedIds={selectedCollectionIds}
                    aiSuggestedName={proposal.categoryName}
                    onChangeSelectedIds={(nextIds, lastName) => {
                      setSelectedCollectionIds(nextIds);
                      setProposal(prev => prev ? {
                        ...prev,
                        collectionId: nextIds[0],
                        collectionIds: nextIds,
                        categoryName: lastName || prev.categoryName,
                      } : null);
                    }}
                  />

                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>
                      Description courte
                    </label>
                    <textarea
                      rows={2}
                      value={proposal.shortDescription}
                      onChange={e => setProposal({ ...proposal, shortDescription: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                    />
                  </div>

                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                        Description détaillée
                      </label>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setDescViewMode(descViewMode === 'preview' ? 'html' : 'preview')}
                          style={{ fontSize: '11px', background: '#f1f5f9', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
                        >
                          {descViewMode === 'preview' ? 'Modifier HTML' : 'Aperçu'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerate('description')}
                          disabled={regeneratingField === 'description'}
                          style={{ fontSize: '11px', background: '#f1f5f9', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
                        >
                          {regeneratingField === 'description' ? '...' : 'Régénérer'}
                        </button>
                      </div>
                    </div>
                    {descViewMode === 'preview' ? (
                      <div
                        dangerouslySetInnerHTML={{ __html: proposal.description || '' }}
                        style={{ minHeight: '140px', maxHeight: '280px', overflowY: 'auto', padding: '12px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px', lineHeight: 1.5 }}
                      />
                    ) : (
                      <textarea
                        rows={8}
                        value={proposal.description || ''}
                        onChange={e => setProposal({ ...proposal, description: e.target.value })}
                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontFamily: 'monospace', boxSizing: 'border-box' }}
                      />
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2 : VARIANTES VENDEUR & OPTION GROUPS */}
              {activeTab === 'variants' && (
                <div style={{ display: 'grid', gap: '16px' }}>
                  {/* Bloc 1 : Variantes réellement créées par le vendeur (vérification + correction directe) */}
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                      Variantes créées par le vendeur (vérifiez la photo et corrigez l'option si besoin)
                    </h4>
                    <p style={{ margin: '0 0 10px 0', fontSize: '12px', color: '#64748b' }}>
                      Si le vendeur s'est trompé (ex: photo jaune mais marqué Vert), changez la valeur directement ici : elle sera enregistrée en même temps.
                    </p>
                    {!analysis?.sellerVariants || analysis.sellerVariants.length === 0 ? (
                      <div style={{ fontSize: '12px', color: '#64748b' }}>Aucune variante trouvée sur cette soumission.</div>
                    ) : (
                      <div style={{ display: 'grid', gap: '10px' }}>
                        {analysis.sellerVariants.map(v => {
                          const currentEdits = variantOptionEdits[v.id] || {};
                          const activeGroupsForEdit = selectedOptionGroups.length > 0
                            ? selectedOptionGroups
                            : (v.options || []).map(o => ({ name: o.groupName, values: [o.value] }));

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
                              {v.imageUrl ? (
                                <img
                                  src={v.imageUrl}
                                  alt={v.name}
                                  style={{ width: '60px', height: '60px', borderRadius: '6px', objectFit: 'cover', border: '1px solid #cbd5e1', background: '#fff' }}
                                />
                              ) : (
                                <div style={{ width: '60px', height: '60px', borderRadius: '6px', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', color: '#64748b' }}>
                                  Pas d'image
                                </div>
                              )}
                              <div style={{ flex: 1, minWidth: '220px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{v.name}</div>
                                  <span style={{ fontSize: '12px', fontWeight: 800, color: '#166534', background: '#dcfce7', padding: '2px 8px', borderRadius: '6px' }}>
                                    Prix offre : {Math.round(v.price || 0).toLocaleString('fr-FR')} FCFA
                                  </span>
                                </div>
                                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                                  Stock : <strong>{v.stockOnHand}</strong>
                                  {v.sku ? ` • SKU : ${v.sku}` : ''}
                                </div>
                                {v.options && v.options.length > 0 && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#92400e' }}>
                                      Options mises par le vendeur :
                                    </span>
                                    {v.options.map((o: any, oi: number) => (
                                      <span
                                        key={oi}
                                        style={{
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          padding: '2px 8px',
                                          borderRadius: '6px',
                                          background: '#fef3c7',
                                          color: '#92400e',
                                          border: '1px solid #fcd34d',
                                        }}
                                      >
                                        {o.groupName} : {o.value}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {activeGroupsForEdit.length > 0 && (
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                                    {activeGroupsForEdit.map(grp => {
                                      const existingGrp = globalOptionGroups.find(g => g.name.toLowerCase() === grp.name.toLowerCase());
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
                                                setVariantOptionEdits(prev => ({
                                                  ...prev,
                                                  [v.id]: { ...(prev[v.id] || {}), [grp.name]: val },
                                                }));
                                              }
                                            }}
                                            style={{ border: 'none', background: 'transparent', fontSize: '12px', fontWeight: 600, color: '#0f172a', cursor: 'pointer' }}
                                          >
                                            <option value="">-- Choisir --</option>
                                            {choices.map(c => (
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

                  {/* Bloc 2 : Option Groups Officiels */}
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                      Option Groups du catalogue officiel
                    </h4>
                    <p style={{ margin: '0 0 12px 0', fontSize: '12px', color: '#64748b' }}>
                      Sélectionnez les groupes d'options existants sur Ahizan, ou créez-en un nouveau si besoin.
                    </p>

                    {/* Groupes existants sur la plateforme */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
                      {globalOptionGroups.map(grp => {
                        const isSelected = selectedOptionGroups.some(s => s.name.toLowerCase() === grp.name.toLowerCase());
                        return (
                          <button
                            key={grp.id}
                            type="button"
                            onClick={() => toggleExistingOptionGroup(grp)}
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

                    {/* Valeurs pour chaque groupe retenu */}
                    {selectedOptionGroups.length > 0 && (
                      <div style={{ display: 'grid', gap: '10px', marginBottom: '14px' }}>
                        {selectedOptionGroups.map((sg, idx) => {
                          const existing = globalOptionGroups.find(
                            g => g.name.toLowerCase() === sg.name.toLowerCase() || (sg.existingGroupId && g.id === sg.existingGroupId)
                          );
                          const allKnownValues = Array.from(
                            new Set([
                              ...(existing?.options?.map(o => o.name) || []),
                              ...(sg.values || []),
                              ...(sg.newValues || []),
                            ])
                          );
                          const isNew = sg.isNewGroup || !existing;

                          return (
                            <div key={idx} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', background: '#f8fafc' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <strong style={{ fontSize: '13px', color: '#0f172a' }}>{sg.name}</strong>
                                  <span style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    background: isNew ? '#fef3c7' : '#dcfce7',
                                    color: isNew ? '#92400e' : '#166534',
                                  }}>
                                    {isNew ? 'Nouveau groupe à créer' : 'Groupe existant'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setSelectedOptionGroups(prev => prev.filter((_, i) => i !== idx))}
                                  style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '12px', cursor: 'pointer', fontWeight: 700 }}
                                >
                                  Retirer
                                </button>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {allKnownValues.map(val => {
                                  const checked = sg.values.includes(val);
                                  const isNewVal = !existing?.options?.some(o => o.name.toLowerCase() === val.toLowerCase());
                                  return (
                                    <button
                                      key={val}
                                      type="button"
                                      onClick={() => toggleOptionValueInGroup(sg.name, val)}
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
                                      {checked ? '✓ ' : ''}{val}{isNewVal ? ' (nouveau)' : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Créer un nouveau groupe si absent */}
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid #e2e8f0', paddingTop: '10px' }}>
                      <input
                        type="text"
                        placeholder="Nouveau groupe (ex: Pointure)"
                        value={newGroupName}
                        onChange={e => setNewGroupName(e.target.value)}
                        style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', minWidth: '170px' }}
                      />
                      <input
                        type="text"
                        placeholder="Valeurs séparées par virgule (ex: 40, 41, 42)"
                        value={newGroupValuesText}
                        onChange={e => setNewGroupValuesText(e.target.value)}
                        style={{ flex: 1, padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', minWidth: '200px' }}
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomOptionGroup}
                        style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f1f5f9', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                      >
                        + Ajouter
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3 : PHOTOS */}
              {activeTab === 'images' && (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <div>
                      <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                        Photos du produit
                      </h4>
                      <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                        Cliquez sur une photo pour la garder/retirer, et sur ★ pour la photo principale.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRegenerate('images')}
                      disabled={regeneratingField === 'images'}
                      style={{ fontSize: '11px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', padding: '6px 10px', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}
                    >
                      {regeneratingField === 'images' ? '...' : 'Chercher d\'autres photos'}
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '10px' }}>
                    {(proposal.suggestedOfficialImages || []).map(img => {
                      const isSelected = selectedImageIds.has(img.id);
                      const isPrimary = img.id === primaryImageId || img.isPrimary;
                      return (
                        <div
                          key={img.id}
                          onClick={() => toggleImageSelection(img.id)}
                          style={{
                            border: isSelected ? '2px solid #16a34a' : '1px solid #e2e8f0',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            cursor: 'pointer',
                            background: '#f8fafc',
                          }}
                        >
                          <div style={{ height: '110px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', padding: '6px' }}>
                            <img src={img.previewUrl || img.url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                          </div>
                          <div style={{ padding: '6px 8px', fontSize: '10px', color: '#475569', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f1f5f9' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '85px' }}>
                              {img.label || 'Photo'}
                            </span>
                            <button
                              type="button"
                              onClick={e => setAsPrimaryImage(img.id, e)}
                              style={{
                                background: isPrimary ? '#fbbf24' : '#e2e8f0',
                                border: 'none',
                                borderRadius: '4px',
                                padding: '2px 5px',
                                cursor: 'pointer',
                                fontSize: '10px',
                              }}
                              title="Définir comme photo principale"
                            >
                              ★
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer simple */}
        <div style={{
          padding: '14px 20px',
          background: '#ffffff',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
        }}>
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            {proposal && `${selectedCollectionIds.length} collection(s) • ${selectedOptionGroups.length} option group(s) • ${selectedImageIds.size} photo(s)`}
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              onClick={onClose}
              style={{ padding: '9px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}
            >
              Annuler
            </button>

            {proposal && (
              <>
                <button
                  type="button"
                  onClick={handleReject}
                  disabled={isSaving}
                  style={{ padding: '9px 16px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fee2e2', color: '#991b1b', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
                >
                  Rejeter
                </button>

                {(regraftTargetProduct || analysis?.duplicateMatch?.found) && (
                  <button
                    type="button"
                    onClick={() => handleApply(true)}
                    disabled={isSaving}
                    style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', background: '#0284c7', color: '#ffffff', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Re-greffer sur {(regraftTargetProduct?.name || analysis?.duplicateMatch?.targetProductName || `#${analysis?.duplicateMatch?.targetProductId}`).slice(0, 28)}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleApply(false)}
                  disabled={isSaving}
                  style={{ padding: '9px 18px', borderRadius: '8px', border: 'none', background: isSaving ? '#94a3b8' : '#16a34a', color: '#ffffff', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
                >
                  {isSaving ? 'Enregistrement...' : 'Valider la fiche'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
