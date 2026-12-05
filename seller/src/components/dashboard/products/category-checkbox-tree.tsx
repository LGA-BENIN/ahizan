'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, ChevronRight, Search, Folder, FolderOpen, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

interface CollectionNode {
    id: string;
    name: string;
    slug: string;
    children?: CollectionNode[];
}

interface CategoryCheckboxTreeProps {
    collectionTree: CollectionNode[];
    selectedIds: string[];
    onChange: (ids: string[]) => void;
    isProposingCategory?: boolean;
    onToggleProposeCategory?: (active: boolean) => void;
    proposedCategoryName?: string;
    onProposedCategoryNameChange?: (name: string) => void;
    categorySuggestions?: Array<{ id: string; name: string; slug: string; parentName?: string; score: number }>;
    onSelectSuggestedCategory?: (id: string, name: string) => void;
}

export default function CategoryCheckboxTree({
    collectionTree,
    selectedIds,
    onChange,
    isProposingCategory,
    onToggleProposeCategory,
    proposedCategoryName = '',
    onProposedCategoryNameChange,
    categorySuggestions = [],
    onSelectSuggestedCategory,
}: CategoryCheckboxTreeProps) {
    const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
    const [searchQuery, setSearchQuery] = useState('');
    // "Autre" inline option state
    const [showAutreInput, setShowAutreInput] = useState(false);
    const [autreValue, setAutreValue] = useState('');
    const autreInputRef = useRef<HTMLInputElement>(null);

    // Extract any existing "autre:..." custom entry from selectedIds
    const autreId = selectedIds.find(id => id.startsWith('autre:'));
    const autreChecked = !!autreId;

    const toggleExpand = (id: string) => {
        setExpandedIds((prev: Record<string, boolean>) => ({ ...prev, [id]: !prev[id] }));
    };

    const getAncestorIds = (nodes: CollectionNode[], targetId: string, currentPath: string[] = []): string[] | null => {
        for (const node of nodes) {
            if (node.id === targetId) {
                return currentPath;
            }
            if (node.children && node.children.length > 0) {
                const found = getAncestorIds(node.children, targetId, [...currentPath, node.id]);
                if (found !== null) return found;
            }
        }
        return null;
    };

    const getDescendantIds = (nodes: CollectionNode[], targetId: string): string[] => {
        const findNodeAndGetDescendants = (list: CollectionNode[]): string[] | null => {
            for (const node of list) {
                if (node.id === targetId) {
                    const collect = (n: CollectionNode): string[] => {
                        let acc: string[] = [];
                        if (n.children) {
                            for (const c of n.children) {
                                acc.push(c.id);
                                acc.push(...collect(c));
                            }
                        }
                        return acc;
                    };
                    return collect(node);
                }
                if (node.children && node.children.length > 0) {
                    const res = findNodeAndGetDescendants(node.children);
                    if (res !== null) return res;
                }
            }
            return null;
        };
        return findNodeAndGetDescendants(nodes) || [];
    };

    const handleCheckboxChange = (id: string, checked: boolean) => {
        if (checked) {
            const ancestors = getAncestorIds(collectionTree, id) || [];
            const newIds = Array.from(new Set([...selectedIds, id, ...ancestors]));
            onChange(newIds);
        } else {
            const descendants = getDescendantIds(collectionTree, id);
            const toRemove = new Set([id, ...descendants]);
            onChange(selectedIds.filter((x) => !toRemove.has(x)));
        }
    };

    // Handle "Autre" checkbox toggle
    const handleAutreCheckboxChange = (checked: boolean) => {
        if (checked) {
            setShowAutreInput(true);
            setTimeout(() => autreInputRef.current?.focus(), 50);
        } else {
            onChange(selectedIds.filter(id => !id.startsWith('autre:')));
            setShowAutreInput(false);
            setAutreValue('');
        }
    };

    // Confirm "Autre" value
    const confirmAutreValue = () => {
        const trimmed = autreValue.trim();
        if (!trimmed) {
            setShowAutreInput(false);
            return;
        }
        const without = selectedIds.filter(id => !id.startsWith('autre:'));
        onChange([...without, `autre:${trimmed}`]);
        setShowAutreInput(false);
    };

    const matchesSearch = (node: CollectionNode, query: string): boolean => {
        if (!query) return true;
        const normalizedQuery = query.toLowerCase();
        if (node.name.toLowerCase().includes(normalizedQuery)) return true;
        if (node.children) {
            return node.children.some((child) => matchesSearch(child, query));
        }
        return false;
    };

    const handleExpandAllMatching = (nodes: CollectionNode[], query: string, acc: Record<string, boolean> = {}): Record<string, boolean> => {
        if (!query) return {};
        for (const node of nodes) {
            if (node.children && node.children.length > 0) {
                const childMatches = node.children.some(child => matchesSearch(child, query));
                if (childMatches) {
                    acc[node.id] = true;
                    handleExpandAllMatching(node.children, query, acc);
                }
            }
        }
        return acc;
    };

    useEffect(() => {
        if (searchQuery) {
            const newExpanded = handleExpandAllMatching(collectionTree, searchQuery);
            setExpandedIds((prev: Record<string, boolean>) => {
                const hasNew = Object.keys(newExpanded).some(k => !prev[k]);
                if (hasNew) return { ...prev, ...newExpanded };
                return prev;
            });
        }
    }, [searchQuery, collectionTree]);

    const expandAll = () => {
        const acc: Record<string, boolean> = {};
        const recurse = (nodes: CollectionNode[]) => {
            for (const node of nodes) {
                if (node.children && node.children.length > 0) {
                    acc[node.id] = true;
                    recurse(node.children);
                }
            }
        };
        recurse(collectionTree);
        setExpandedIds(acc);
    };

    const collapseAll = () => setExpandedIds({});

    const renderNode = (node: CollectionNode, depth = 0, ancestorMatched = false) => {
        const normalizedQuery = searchQuery.trim().toLowerCase();
        const selfMatches = !normalizedQuery || node.name.toLowerCase().includes(normalizedQuery);
        if (normalizedQuery && !ancestorMatched && !matchesSearch(node, normalizedQuery)) return null;

        const hasChildren = node.children && node.children.length > 0;
        const isExpanded = !!expandedIds[node.id];
        const isChecked = selectedIds.includes(node.id);

        return (
            <div key={node.id} className="select-none">
                <div
                    className="flex items-center gap-2 py-1.5 px-2 hover:bg-muted/40 rounded-lg transition-colors cursor-pointer group"
                    style={{ paddingLeft: `${Math.max(8, depth * 24)}px` }}
                >
                    {hasChildren ? (
                        <button
                            type="button"
                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); toggleExpand(node.id); }}
                            className="p-1 rounded hover:bg-muted text-muted-foreground transition-colors flex items-center justify-center shrink-0 w-6 h-6"
                        >
                            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                    ) : (
                        <div className="w-6 shrink-0" />
                    )}
                    <Checkbox
                        id={`category-${node.id}`}
                        checked={isChecked}
                        onCheckedChange={(checked: boolean | 'indeterminate') => handleCheckboxChange(node.id, checked === true)}
                        className="rounded border-muted-foreground/30 focus-visible:ring-primary/20 shrink-0"
                    />
                    <label
                        htmlFor={`category-${node.id}`}
                        className="flex items-center gap-2 text-sm font-medium text-foreground cursor-pointer flex-grow py-0.5"
                    >
                        {hasChildren ? (
                            isExpanded ? <FolderOpen className="w-4 h-4 text-primary/70 shrink-0" /> : <Folder className="w-4 h-4 text-primary/70 shrink-0" />
                        ) : (
                            <Folder className="w-4 h-4 text-muted-foreground/50 shrink-0" />
                        )}
                        <span className={isChecked ? 'font-bold text-primary' : ''}>{node.name}</span>
                    </label>
                </div>
                {hasChildren && isExpanded && (
                    <div className="mt-0.5 border-l border-border/50 ml-5 pl-1 transition-all duration-300">
                        {node.children!.map((child) => renderNode(child, depth + 1, ancestorMatched || selfMatches))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-3 border border-border bg-card rounded-2xl p-4 shadow-sm">
            {/* Header controls */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-grow">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                        type="text"
                        placeholder="Rechercher une catégorie..."
                        value={searchQuery}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                        className="pl-9 h-10 sm:h-9 text-xs rounded-xl"
                    />
                </div>
                <div className="grid grid-cols-2 sm:flex items-center gap-1.5 shrink-0">
                    <Button type="button" variant="outline" size="sm" onClick={expandAll} className="h-9 px-3 text-[10px] uppercase font-bold tracking-wider rounded-xl">
                        Tout dérouler
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={collapseAll} className="h-9 px-3 text-[10px] uppercase font-bold tracking-wider rounded-xl">
                        Tout replier
                    </Button>
                </div>
            </div>

            {/* Tree Container */}
            <div className="max-h-[300px] overflow-y-auto pr-1 space-y-1 divide-y divide-border/20 border-t pt-2 mt-2">
                {collectionTree.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">Aucune catégorie disponible</p>
                ) : (
                    collectionTree.map((node) => renderNode(node, 0))
                )}
            </div>

            {/* ── Autre catégorie (Proposer) ── */}
            <div className="border-t pt-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                            if (onToggleProposeCategory) {
                                onToggleProposeCategory(!isProposingCategory);
                            } else {
                                handleAutreCheckboxChange(!(autreChecked || showAutreInput));
                            }
                        }}
                        className="h-8 px-3.5 text-xs font-bold rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs cursor-pointer flex items-center gap-1.5"
                    >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Autre catégorie (Proposer)</span>
                    </Button>
                    {(isProposingCategory && proposedCategoryName.trim()) && (
                        <span className="text-[11px] font-bold text-primary">
                            Proposée : « {proposedCategoryName.trim()} »
                        </span>
                    )}
                </div>

                {onToggleProposeCategory ? (
                    isProposingCategory && (
                        <div className="p-3 rounded-xl bg-primary/5 border border-primary/25 space-y-2">
                            <div className="text-[11px] text-muted-foreground">
                                <span className="font-semibold text-foreground">Catégorie parente (via l&apos;arbre ci-dessus) : </span>
                                {selectedIds.filter(id => !id.startsWith('autre:')).length > 0 ? (
                                    <span className="font-bold text-primary">
                                        {(() => {
                                            const realIds = selectedIds.filter(id => !id.startsWith('autre:'));
                                            const lastId = realIds[realIds.length - 1];
                                            const findName = (nodes: CollectionNode[]): string | null => {
                                                for (const n of nodes) {
                                                    if (n.id === lastId) return n.name;
                                                    if (n.children) {
                                                        const found = findName(n.children);
                                                        if (found) return found;
                                                    }
                                                }
                                                return null;
                                            };
                                            return findName(collectionTree) || `Catégorie #${lastId}`;
                                        })()}
                                    </span>
                                ) : (
                                    <span className="italic">Racine (cochez une catégorie ci-dessus si c&apos;est une sous-catégorie)</span>
                                )}
                            </div>
                            <Input
                                type="text"
                                placeholder="Nom de la nouvelle catégorie (ex: Montres connectées GPS)..."
                                value={proposedCategoryName}
                                onChange={(e) => onProposedCategoryNameChange?.(e.target.value)}
                                className="h-9 text-xs rounded-lg bg-background"
                            />
                            {categorySuggestions.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-0.5">
                                    <span className="text-amber-700 font-semibold">Catégorie existante proche :</span>
                                    {categorySuggestions.map((s) => (
                                        <button
                                            key={s.id}
                                            type="button"
                                            onClick={() => onSelectSuggestedCategory?.(s.id, s.name)}
                                            className="px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-800 border border-amber-500/30 font-semibold hover:bg-amber-500/25 cursor-pointer"
                                        >
                                            {s.parentName ? `${s.parentName} > ` : ''}{s.name} (Utiliser)
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )
                ) : (
                    showAutreInput && (
                        <div className="flex items-center gap-2">
                            <Input
                                ref={autreInputRef}
                                type="text"
                                placeholder="Saisir le nom de la catégorie..."
                                value={autreValue}
                                onChange={(e) => setAutreValue(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), confirmAutreValue())}
                                className="h-9 text-xs rounded-lg flex-1"
                            />
                            <Button type="button" size="sm" onClick={confirmAutreValue} className="h-9 px-3 text-[10px] font-bold uppercase">
                                Valider
                            </Button>
                        </div>
                    )
                )}
            </div>

            {/* Summary */}
            {selectedIds.length > 0 && (
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold border-t pt-2.5 flex items-center justify-between">
                    <span>{selectedIds.length} catégorie(s) sélectionnée(s)</span>
                    <button
                        type="button"
                        onClick={() => { onChange([]); setShowAutreInput(false); setAutreValue(''); }}
                        className="text-destructive hover:underline font-extrabold"
                    >
                        Tout décocher
                    </button>
                </div>
            )}
        </div>
    );
}
