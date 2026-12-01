import React, { useState, useEffect, useMemo } from 'react';

export interface CollectionTreeNode {
  id: string;
  name: string;
  slug?: string;
  children?: CollectionTreeNode[];
}

export function getAncestorIds(
  nodes: CollectionTreeNode[],
  targetId: string,
  path: string[] = []
): string[] | null {
  for (const node of nodes) {
    if (String(node.id) === String(targetId)) return path;
    if (node.children && node.children.length > 0) {
      const sub = getAncestorIds(node.children, targetId, [...path, String(node.id)]);
      if (sub) return sub;
    }
  }
  return null;
}

export function getDescendantIds(node: CollectionTreeNode): string[] {
  const ids: string[] = [];
  if (node.children) {
    for (const child of node.children) {
      ids.push(String(child.id));
      ids.push(...getDescendantIds(child));
    }
  }
  return ids;
}

export function findNodeById(
  nodes: CollectionTreeNode[],
  id?: string
): CollectionTreeNode | null {
  if (!id) return null;
  for (const node of nodes) {
    if (String(node.id) === String(id)) return node;
    if (node.children) {
      const found = findNodeById(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Ensures every selected collection also includes its parent collections
 * (excluding __root_collection__ / ID 1).
 */
export function expandIdsWithAncestors(
  tree: CollectionTreeNode[],
  ids: string[]
): string[] {
  const result = new Set<string>();
  for (const rawId of ids) {
    const id = String(rawId);
    if (id === '1') continue;
    result.add(id);
    const ancestors = getAncestorIds(tree, id) || [];
    for (const anc of ancestors) {
      if (anc !== '1') result.add(anc);
    }
  }
  return Array.from(result);
}

export function CategoryTreeSelector({
  collectionTree,
  selectedIds = [],
  onChangeSelectedIds,
  aiSuggestedName,
}: {
  collectionTree: CollectionTreeNode[];
  selectedIds: string[];
  onChangeSelectedIds: (nextIds: string[], lastSelectedName?: string) => void;
  aiSuggestedName?: string;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Filter out __root_collection__ if present
  const cleanTree = useMemo(() => {
    const filterRoot = (nodes: CollectionTreeNode[]): CollectionTreeNode[] => {
      const out: CollectionTreeNode[] = [];
      for (const n of nodes) {
        if (n.name === '__root_collection__' || n.slug === '__root_collection__' || String(n.id) === '1') {
          if (n.children) out.push(...filterRoot(n.children));
        } else {
          out.push({
            ...n,
            children: n.children ? filterRoot(n.children) : undefined,
          });
        }
      }
      return out;
    };
    return filterRoot(collectionTree);
  }, [collectionTree]);

  const selectedNodes = useMemo(() => {
    return selectedIds
      .map(id => findNodeById(cleanTree, String(id)))
      .filter(Boolean) as CollectionTreeNode[];
  }, [cleanTree, selectedIds]);

  // Auto-expand ancestors of selected collections
  useEffect(() => {
    if (selectedIds.length > 0 && cleanTree.length > 0) {
      const allAncestors: string[] = [];
      for (const selId of selectedIds) {
        const anc = getAncestorIds(cleanTree, String(selId));
        if (anc) allAncestors.push(...anc);
      }
      if (allAncestors.length > 0) {
        setExpandedIds(prev => {
          const next = { ...prev };
          allAncestors.forEach(id => { next[id] = true; });
          return next;
        });
      }
    }
  }, [selectedIds, cleanTree]);

  const handleToggle = (node: CollectionTreeNode) => {
    const id = String(node.id);
    const isAlready = selectedIds.map(String).includes(id);

    if (isAlready) {
      // Unchecking a parent also unchecks its descendants
      const descendants = new Set(getDescendantIds(node));
      const next = selectedIds.filter(x => String(x) !== id && !descendants.has(String(x)));
      onChangeSelectedIds(next);
    } else {
      // Checking a child automatically checks all its parent collections
      const ancestors = getAncestorIds(cleanTree, id) || [];
      const next = Array.from(new Set([...selectedIds.map(String), ...ancestors, id]));
      onChangeSelectedIds(next, node.name);
    }
  };

  const handleRemove = (id: string) => {
    const node = findNodeById(cleanTree, id);
    if (node) {
      const descendants = new Set(getDescendantIds(node));
      onChangeSelectedIds(selectedIds.filter(x => String(x) !== String(id) && !descendants.has(String(x))));
    } else {
      onChangeSelectedIds(selectedIds.filter(x => String(x) !== String(id)));
    }
  };

  const matchesSearch = (node: CollectionTreeNode, query: string): boolean => {
    if (!query) return true;
    const q = query.toLowerCase();
    if (node.name.toLowerCase().includes(q)) return true;
    if (node.children) return node.children.some(child => matchesSearch(child, query));
    return false;
  };

  const expandAll = () => {
    const acc: Record<string, boolean> = {};
    const recurse = (nodes: CollectionTreeNode[]) => {
      for (const node of nodes) {
        if (node.children && node.children.length > 0) {
          acc[node.id] = true;
          recurse(node.children);
        }
      }
    };
    recurse(cleanTree);
    setExpandedIds(acc);
  };

  const collapseAll = () => setExpandedIds({});

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const renderNode = (node: CollectionTreeNode, depth = 0) => {
    if (searchQuery && !matchesSearch(node, searchQuery)) return null;
    const hasChildren = !!(node.children && node.children.length > 0);
    const isExpanded = !!expandedIds[node.id] || !!searchQuery;
    const isChecked = selectedIds.map(String).includes(String(node.id));

    return (
      <div key={node.id} style={{ userSelect: 'none' }}>
        <div
          onClick={() => handleToggle(node)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 8px',
            paddingLeft: `${Math.max(8, depth * 20)}px`,
            borderRadius: '6px',
            background: isChecked ? '#f0fdf4' : 'transparent',
            border: isChecked ? '1px solid #bbf7d0' : '1px solid transparent',
            cursor: 'pointer',
            margin: '2px 0',
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={e => toggleExpand(node.id, e)}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '2px 4px',
                cursor: 'pointer',
                fontSize: '11px',
                color: '#64748b',
              }}
            >
              {isExpanded ? '▼' : '▶'}
            </button>
          ) : (
            <div style={{ width: '16px' }} />
          )}

          <input
            type="checkbox"
            checked={isChecked}
            onChange={() => {}}
            style={{ cursor: 'pointer', accentColor: '#16a34a' }}
          />

          <span style={{ fontSize: '13px', fontWeight: isChecked ? 700 : 500, color: isChecked ? '#166534' : '#1e293b' }}>
            {node.name}
          </span>
        </div>

        {hasChildren && isExpanded && (
          <div style={{ marginLeft: '12px', borderLeft: '1px solid #e2e8f0', paddingLeft: '4px' }}>
            {node.children!.map(child => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
        <label style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', textTransform: 'uppercase' }}>
          Catégories / Collections (les parents sont cochés automatiquement)
        </label>
        {aiSuggestedName && (
          <span style={{ fontSize: '11px', background: '#f1f5f9', color: '#334155', padding: '3px 8px', borderRadius: '6px', fontWeight: 600 }}>
            Suggestion IA : {aiSuggestedName}
          </span>
        )}
      </div>

      {/* Selected summary */}
      <div style={{
        background: selectedNodes.length > 0 ? '#f8fafc' : '#fffbeb',
        border: selectedNodes.length > 0 ? '1px solid #e2e8f0' : '1px solid #fde68a',
        borderRadius: '8px',
        padding: '8px 12px',
        marginBottom: '10px',
      }}>
        {selectedNodes.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
            {selectedNodes.map(node => (
              <span
                key={node.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#dcfce7',
                  border: '1px solid #86efac',
                  color: '#166534',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                <span>{node.name}</span>
                <button
                  type="button"
                  onClick={e => { e.stopPropagation(); handleRemove(node.id); }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontWeight: 800, padding: 0, fontSize: '12px' }}
                >
                  ✕
                </button>
              </span>
            ))}
            {selectedNodes.length > 1 && (
              <button
                type="button"
                onClick={() => onChangeSelectedIds([])}
                style={{ background: '#fee2e2', border: '1px solid #fca5a5', color: '#b91c1c', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
              >
                Tout retirer
              </button>
            )}
          </div>
        ) : (
          <div style={{ fontSize: '12px', color: '#b45309', fontWeight: 600 }}>
            Aucune collection sélectionnée. Cochez au moins une catégorie ci-dessous.
          </div>
        )}
      </div>

      {/* Search & Expand/Collapse */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Rechercher une catégorie..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{ flex: 1, padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
        />
        <button type="button" onClick={expandAll} style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
          Tout déplier
        </button>
        <button type="button" onClick={collapseAll} style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
          Tout replier
        </button>
      </div>

      {/* Tree */}
      <div style={{ maxHeight: '220px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '6px', background: '#f8fafc' }}>
        {cleanTree.length === 0 ? (
          <div style={{ padding: '16px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
            Chargement des catégories...
          </div>
        ) : (
          cleanTree.map(node => renderNode(node, 0))
        )}
      </div>
    </div>
  );
}
