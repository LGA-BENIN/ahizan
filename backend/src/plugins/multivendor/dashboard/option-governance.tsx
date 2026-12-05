import React, { useEffect, useState } from 'react';

export const OptionGovernanceComponent: React.FC = () => {
    const [activeSection, setActiveSection] = useState<'moderation' | 'duplicates' | 'aliases'>('moderation');
    const [statusFilter, setStatusFilter] = useState<string>('ALL');
    const [groups, setGroups] = useState<any[]>([]);
    const [options, setOptions] = useState<any[]>([]);
    const [officialGroups, setOfficialGroups] = useState<any[]>([]);
    const [groupClusters, setGroupClusters] = useState<any[]>([]);
    const [optionClusters, setOptionClusters] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [mergeTargetGroup, setMergeTargetGroup] = useState<Record<string, string>>({});
    const [mergeTargetOption, setMergeTargetOption] = useState<Record<string, string>>({});
    const [aliasSearch, setAliasSearch] = useState('');
    const [manualGrpSrc, setManualGrpSrc] = useState('');
    const [manualGrpTgt, setManualGrpTgt] = useState('');
    const [manualOptGroupId, setManualOptGroupId] = useState('');
    const [manualOptSrc, setManualOptSrc] = useState('');
    const [manualOptTgt, setManualOptTgt] = useState('');

    const loadData = async (filter = statusFilter) => {
        setLoading(true);
        try {
            const res = await fetch('/admin-api', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    query: `
                        query OptionGovernanceDashboard($status: String) {
                            pendingOptionGovernance(status: $status) {
                                groups {
                                    id code name scope moderationStatus
                                    createdByVendorId vendorName
                                    sourceProductId sourceProductName usageCount
                                }
                                options {
                                    id code name groupId groupName scope moderationStatus
                                    createdByVendorId vendorName
                                    sourceProductId sourceProductName usageCount
                                }
                            }
                            getGlobalOptionGroups {
                                id code name
                                options { id code name }
                            }
                            detectOptionDuplicateClusters {
                                groupClusters {
                                    reason
                                    canonical { id code name scope moderationStatus aliases usageCount }
                                    duplicates { id code name scope moderationStatus aliases usageCount }
                                }
                                optionClusters {
                                    groupId groupName reason
                                    canonical { id code name scope moderationStatus aliases usageCount }
                                    duplicates { id code name scope moderationStatus aliases usageCount }
                                }
                            }
                        }
                    `,
                    variables: { status: filter },
                }),
            });
            const json = await res.json();
            if (json.data?.pendingOptionGovernance) {
                setGroups(json.data.pendingOptionGovernance.groups || []);
                setOptions(json.data.pendingOptionGovernance.options || []);
            }
            if (json.data?.getGlobalOptionGroups) {
                setOfficialGroups(json.data.getGlobalOptionGroups);
            }
            if (json.data?.detectOptionDuplicateClusters) {
                setGroupClusters(json.data.detectOptionDuplicateClusters.groupClusters || []);
                setOptionClusters(json.data.detectOptionDuplicateClusters.optionClusters || []);
            }
        } catch (err) {
            console.error('[OptionGovernance] Load failed:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData(statusFilter);
    }, [statusFilter]);

    const runMutation = async (key: string, query: string, variables: any, msg: string) => {
        setBusyId(key);
        try {
            const res = await fetch('/admin-api', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ query, variables }),
            });
            const json = await res.json();
            if (json.errors?.length) {
                alert(`Erreur : ${json.errors[0].message}`);
                return;
            }
            await loadData(statusFilter);
            alert(msg);
        } catch (err: any) {
            alert(`Erreur : ${err?.message || 'inconnue'}`);
        } finally {
            setBusyId(null);
        }
    };

    const statusBadgeStyle = (status: string) => {
        if (status === 'APPROVED') return { bg: '#dcfce7', color: '#166534' };
        if (status === 'REJECTED') return { bg: '#fee2e2', color: '#991b1b' };
        if (status === 'DRAFT') return { bg: '#f1f5f9', color: '#475569' };
        return { bg: '#fef3c7', color: '#b45309' };
    };

    const totalDuplicatesCount = groupClusters.length + optionClusters.length;

    const allGroupsForManualMerge = React.useMemo(() => {
        const map = new Map<string, any>();
        for (const og of officialGroups) {
            map.set(String(og.id), { ...og, scopeLabel: 'Officiel', options: (og.options || []).filter((o: any) => !String(o.id).startsWith('canon_')) });
        }
        for (const lg of groups) {
            if (!map.has(String(lg.id))) {
                map.set(String(lg.id), { ...lg, scopeLabel: lg.scope === 'VENDOR' ? 'Boutique' : 'Produit', options: [] });
            }
        }
        for (const lo of options) {
            const g = map.get(String(lo.groupId));
            if (g && !g.options.some((o: any) => String(o.id) === String(lo.id))) {
                g.options.push(lo);
            }
        }
        return Array.from(map.values()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }, [officialGroups, groups, options]);

    const selectedManualGroup = allGroupsForManualMerge.find((g) => String(g.id) === String(manualOptGroupId));

    return (
        <div style={{ padding: '20px', maxWidth: '1300px', margin: '0 auto', fontFamily: 'Inter, system-ui, sans-serif' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '18px' }}>
                <div>
                    <h2 style={{ margin: '0 0 4px 0', fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
                        🧩 Gestion &amp; Fusion des Options Marketplace
                    </h2>
                    <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                        Modérez les options proposées, détectez et fusionnez les doublons en lot, et gérez les alias officiels.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                        onClick={() => setActiveSection('moderation')}
                        style={{
                            padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            border: activeSection === 'moderation' ? '1px solid #0f172a' : '1px solid #cbd5e1',
                            background: activeSection === 'moderation' ? '#0f172a' : '#ffffff',
                            color: activeSection === 'moderation' ? '#ffffff' : '#334155',
                        }}
                    >
                        📋 Propositions ({groups.length + options.length})
                    </button>
                    <button
                        onClick={() => setActiveSection('duplicates')}
                        style={{
                            padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            border: activeSection === 'duplicates' ? '1px solid #0f172a' : '1px solid #cbd5e1',
                            background: activeSection === 'duplicates' ? '#0f172a' : '#ffffff',
                            color: activeSection === 'duplicates' ? '#ffffff' : '#334155',
                            display: 'flex', alignItems: 'center', gap: '6px',
                        }}
                    >
                        <span>🤖 Détection &amp; Fusion Doublons</span>
                        {totalDuplicatesCount > 0 && (
                            <span style={{ background: '#dc2626', color: '#fff', fontSize: '10px', padding: '1px 6px', borderRadius: '999px' }}>
                                {totalDuplicatesCount}
                            </span>
                        )}
                    </button>
                    <button
                        onClick={() => setActiveSection('aliases')}
                        style={{
                            padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                            border: activeSection === 'aliases' ? '1px solid #0f172a' : '1px solid #cbd5e1',
                            background: activeSection === 'aliases' ? '#0f172a' : '#ffffff',
                            color: activeSection === 'aliases' ? '#ffffff' : '#334155',
                        }}
                    >
                        🏷️ Référentiel Officiel &amp; Alias ({officialGroups.length})
                    </button>
                </div>
            </div>

            {loading ? (
                <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Chargement...</div>
            ) : activeSection === 'duplicates' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                    {/* Manual Free Merge Tool */}
                    <div style={{ background: '#ffffff', border: '1px solid #bfdbfe', borderRadius: '14px', padding: '18px' }}>
                        <h3 style={{ margin: '0 0 6px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                            🔀 Fusion Manuelle Libre (même sans suggestion IA)
                        </h3>
                        <p style={{ margin: '0 0 14px 0', fontSize: '12px', color: '#475569' }}>
                            Fusionnez n&apos;importe quel groupe ou valeur en doublon vers sa cible canonique. Toutes les variantes, offres vendeurs et commandes restent intactes.
                        </p>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '14px' }}>
                            {/* Merge two groups */}
                            <div style={{ padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>1. Fusionner deux groupes d&apos;options</div>
                                <select
                                    value={manualGrpSrc}
                                    onChange={(e) => setManualGrpSrc(e.target.value)}
                                    style={{ fontSize: '12px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}
                                >
                                    <option value="">Groupe source (à absorber)...</option>
                                    {allGroupsForManualMerge.map((g) => (
                                        <option key={g.id} value={g.id}>{g.name} (#{g.id} • {g.code} • {g.scopeLabel})</option>
                                    ))}
                                </select>
                                <select
                                    value={manualGrpTgt}
                                    onChange={(e) => setManualGrpTgt(e.target.value)}
                                    style={{ fontSize: '12px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}
                                >
                                    <option value="">Groupe cible (à conserver)...</option>
                                    {allGroupsForManualMerge.filter((g) => String(g.id) !== String(manualGrpSrc)).map((g) => (
                                        <option key={g.id} value={g.id}>{g.name} (#{g.id} • {g.code} • {g.scopeLabel})</option>
                                    ))}
                                </select>
                                <button
                                    disabled={!manualGrpSrc || !manualGrpTgt || busyId === 'manual-grp-merge'}
                                    onClick={() => {
                                        if (!window.confirm('Confirmer la fusion de ce groupe source vers le groupe cible ?')) return;
                                        runMutation(
                                            'manual-grp-merge',
                                            `mutation($src: ID!, $tgt: ID!) { adminMergeOptionGroup(sourceGroupId: $src, targetGroupId: $tgt, addAlias: true) }`,
                                            { src: manualGrpSrc, tgt: manualGrpTgt },
                                            '🔀 Groupes fusionnés avec succès sans casser les variantes !',
                                        );
                                        setManualGrpSrc('');
                                        setManualGrpTgt('');
                                    }}
                                    style={{ background: !manualGrpSrc || !manualGrpTgt ? '#94a3b8' : '#0369a1', color: '#fff', border: 'none', padding: '7px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: !manualGrpSrc || !manualGrpTgt ? 'not-allowed' : 'pointer' }}
                                >
                                    🔀 Fusionner les groupes
                                </button>
                            </div>

                            {/* Merge two values within a group */}
                            <div style={{ padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>2. Fusionner deux valeurs d&apos;un même groupe</div>
                                <select
                                    value={manualOptGroupId}
                                    onChange={(e) => {
                                        setManualOptGroupId(e.target.value);
                                        setManualOptSrc('');
                                        setManualOptTgt('');
                                    }}
                                    style={{ fontSize: '12px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}
                                >
                                    <option value="">Choisir d&apos;abord un groupe...</option>
                                    {allGroupsForManualMerge.filter((g) => (g.options || []).length >= 2).map((g) => (
                                        <option key={g.id} value={g.id}>{g.name} ({g.options.length} valeurs • {g.scopeLabel})</option>
                                    ))}
                                </select>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                                    <select
                                        value={manualOptSrc}
                                        disabled={!selectedManualGroup}
                                        onChange={(e) => setManualOptSrc(e.target.value)}
                                        style={{ fontSize: '12px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}
                                    >
                                        <option value="">Valeur source...</option>
                                        {(selectedManualGroup?.options || []).map((o: any) => (
                                            <option key={o.id} value={o.id}>{o.name} (#{o.id} • {o.code})</option>
                                        ))}
                                    </select>
                                    <select
                                        value={manualOptTgt}
                                        disabled={!selectedManualGroup}
                                        onChange={(e) => setManualOptTgt(e.target.value)}
                                        style={{ fontSize: '12px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}
                                    >
                                        <option value="">Valeur cible...</option>
                                        {(selectedManualGroup?.options || []).filter((o: any) => String(o.id) !== String(manualOptSrc)).map((o: any) => (
                                            <option key={o.id} value={o.id}>{o.name} (#{o.id} • {o.code})</option>
                                        ))}
                                    </select>
                                </div>
                                <button
                                    disabled={!manualOptSrc || !manualOptTgt || busyId === 'manual-opt-merge'}
                                    onClick={() => {
                                        if (!window.confirm('Confirmer la fusion de cette valeur source vers la valeur cible ?')) return;
                                        runMutation(
                                            'manual-opt-merge',
                                            `mutation($src: ID!, $tgt: ID!) { adminMergeOptionValue(sourceOptionId: $src, targetOptionId: $tgt, addAlias: true) }`,
                                            { src: manualOptSrc, tgt: manualOptTgt },
                                            '🔀 Valeurs fusionnées avec succès sans casser les variantes !',
                                        );
                                        setManualOptSrc('');
                                        setManualOptTgt('');
                                    }}
                                    style={{ background: !manualOptSrc || !manualOptTgt ? '#94a3b8' : '#0369a1', color: '#fff', border: 'none', padding: '7px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: !manualOptSrc || !manualOptTgt ? 'not-allowed' : 'pointer' }}
                                >
                                    🔀 Fusionner les valeurs
                                </button>
                            </div>
                        </div>
                    </div>

                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                                Groupes d&apos;options similaires détectés ({groupClusters.length})
                            </h3>
                            <button
                                onClick={() => loadData(statusFilter)}
                                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                            >
                                🔄 Re-scanner
                            </button>
                        </div>
                        {groupClusters.length === 0 ? (
                            <p style={{ margin: 0, fontSize: '13px', color: '#16a34a', fontWeight: 600 }}>
                                ✅ Aucun doublon de groupe d&apos;options détecté.
                            </p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                {groupClusters.map((cl, idx) => (
                                    <div key={idx} style={{ padding: '14px', borderRadius: '10px', border: '1px solid #fcd34d', background: '#fffbeb', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                                        <div>
                                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#b45309', marginBottom: '4px' }}>
                                                {cl.reason}
                                            </div>
                                            <div style={{ fontSize: '14px', color: '#0f172a' }}>
                                                Cible : <strong>{cl.canonical.name}</strong>{' '}
                                                <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                    (#{cl.canonical.id} • {cl.canonical.code} • {cl.canonical.scope} • {cl.canonical.usageCount} prod.)
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px' }}>
                                                Doublons à fusionner :{' '}
                                                {cl.duplicates.map((d: any) => (
                                                    <span key={d.id} style={{ display: 'inline-block', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '1px 7px', marginRight: '6px', fontSize: '11px', fontWeight: 600 }}>
                                                        {d.name} (#{d.id} • {d.code} • {d.scope} • {d.usageCount} prod.)
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                        <button
                                            disabled={busyId === `batch-grp-${cl.canonical.id}`}
                                            onClick={() => runMutation(
                                                `batch-grp-${cl.canonical.id}`,
                                                `mutation($srcs: [ID!]!, $tgt: ID!) { adminMergeOptionGroupsBatch(sourceGroupIds: $srcs, targetGroupId: $tgt, addAlias: true) }`,
                                                { srcs: cl.duplicates.map((d: any) => d.id), tgt: cl.canonical.id },
                                                `🔀 ${cl.duplicates.length} doublon(s) fusionné(s) dans "${cl.canonical.name}" !`,
                                            )}
                                            style={{ background: '#0369a1', color: '#fff', border: 'none', padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            🔀 Tout fusionner vers « {cl.canonical.name} »
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                        <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                            Valeurs similaires détectées dans un même groupe ({optionClusters.length})
                        </h3>
                        {optionClusters.length === 0 ? (
                            <p style={{ margin: 0, fontSize: '13px', color: '#16a34a', fontWeight: 600 }}>
                                ✅ Aucun doublon de valeur détecté.
                            </p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                {optionClusters.map((cl, idx) => (
                                    <div key={idx} style={{ padding: '12px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                                        <div>
                                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b' }}>
                                                Groupe : {cl.groupName} • {cl.reason}
                                            </div>
                                            <div style={{ fontSize: '13px', color: '#0f172a', marginTop: '2px' }}>
                                                Cible : <strong>{cl.canonical.name}</strong>{' '}
                                                <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                    (#{cl.canonical.id} • {cl.canonical.code} • {cl.canonical.scope} • {cl.canonical.usageCount} var.)
                                                </span>{' '}
                                                ←{' '}
                                                {cl.duplicates.map((d: any) => (
                                                    <span key={d.id} style={{ display: 'inline-block', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '1px 6px', marginRight: '4px', fontSize: '11px' }}>
                                                        {d.name} (#{d.id} • {d.code} • {d.scope} • {d.usageCount} var.)
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                        <button
                                            disabled={busyId === `batch-opt-${cl.canonical.id}`}
                                            onClick={() => runMutation(
                                                `batch-opt-${cl.canonical.id}`,
                                                `mutation($srcs: [ID!]!, $tgt: ID!) { adminMergeOptionValuesBatch(sourceOptionIds: $srcs, targetOptionId: $tgt, addAlias: true) }`,
                                                { srcs: cl.duplicates.map((d: any) => d.id), tgt: cl.canonical.id },
                                                `🔀 Valeurs fusionnées dans "${cl.canonical.name}" !`,
                                            )}
                                            style={{ background: '#0369a1', color: '#fff', border: 'none', padding: '7px 12px', borderRadius: '8px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            🔀 Fusionner vers « {cl.canonical.name} »
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            ) : activeSection === 'aliases' ? (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                        <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                            Référentiel Officiel (GLOBAL) &amp; Synonymes
                        </h3>
                        <input
                            type="text"
                            placeholder="Rechercher un groupe ou une valeur..."
                            value={aliasSearch}
                            onChange={(e) => setAliasSearch(e.target.value)}
                            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', minWidth: '240px' }}
                        />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        {officialGroups
                            .filter((g) => !aliasSearch.trim() || g.name.toLowerCase().includes(aliasSearch.toLowerCase()) || (g.options || []).some((o: any) => o.name.toLowerCase().includes(aliasSearch.toLowerCase())))
                            .map((g) => (
                                <div key={g.id} style={{ padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                        <div>
                                            <strong style={{ fontSize: '14px', color: '#0f172a' }}>{g.name}</strong>{' '}
                                            <span style={{ fontSize: '11px', color: '#64748b' }}>({g.code})</span>
                                        </div>
                                        <button
                                            onClick={() => {
                                                const raw = window.prompt(`Synonymes / alias pour "${g.name}" (séparés par des virgules) :`, '');
                                                if (raw === null) return;
                                                const aliases = raw.split(',').map((s) => s.trim()).filter(Boolean);
                                                runMutation(
                                                    `alias-g-${g.id}`,
                                                    `mutation($id: ID!, $aliases: [String!]!) { adminUpdateOptionAliases(entityType: "GROUP", id: $id, aliases: $aliases) }`,
                                                    { id: g.id, aliases },
                                                    `🏷️ Alias mis à jour pour "${g.name}".`,
                                                );
                                            }}
                                            style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                        >
                                            🏷️ Modifier alias groupe
                                        </button>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                        {(g.options || []).map((o: any) => (
                                            <button
                                                key={o.id}
                                                disabled={String(o.id).startsWith('canon_')}
                                                title={String(o.id).startsWith('canon_') ? 'Valeur canonique virtuelle' : 'Cliquer pour définir des alias'}
                                                onClick={() => {
                                                    if (String(o.id).startsWith('canon_')) return;
                                                    const raw = window.prompt(`Synonymes / alias pour la valeur "${o.name}" (séparés par des virgules) :`, '');
                                                    if (raw === null) return;
                                                    const aliases = raw.split(',').map((s) => s.trim()).filter(Boolean);
                                                    runMutation(
                                                        `alias-o-${o.id}`,
                                                        `mutation($id: ID!, $aliases: [String!]!) { adminUpdateOptionAliases(entityType: "OPTION", id: $id, aliases: $aliases) }`,
                                                        { id: o.id, aliases },
                                                        `🏷️ Alias mis à jour pour "${o.name}".`,
                                                    );
                                                }}
                                                style={{ padding: '3px 9px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '11px', fontWeight: 600, cursor: String(o.id).startsWith('canon_') ? 'default' : 'pointer' }}
                                            >
                                                {o.name}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                    </div>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {[
                            { key: 'ALL', label: 'Tous non-globaux' },
                            { key: 'PENDING', label: 'En attente' },
                            { key: 'DRAFT', label: 'Brouillons' },
                            { key: 'APPROVED', label: 'Approuvés (local)' },
                            { key: 'REJECTED', label: 'Rejetés' },
                        ].map((tab) => (
                            <button
                                key={tab.key}
                                onClick={() => setStatusFilter(tab.key)}
                                style={{
                                    padding: '6px 12px',
                                    borderRadius: '8px',
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    border: statusFilter === tab.key ? '1px solid #0f172a' : '1px solid #cbd5e1',
                                    background: statusFilter === tab.key ? '#0f172a' : '#ffffff',
                                    color: statusFilter === tab.key ? '#ffffff' : '#334155',
                                }}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* 1. Option Groups */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                        <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                            Groupes d&apos;options proposés / locaux ({groups.length})
                        </h3>
                        {groups.length === 0 ? (
                            <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>Aucun groupe d&apos;options dans ce filtre.</p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                {groups.map((grp) => {
                                    const st = statusBadgeStyle(grp.moderationStatus);
                                    return (
                                        <div key={grp.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                                                    <strong style={{ fontSize: '14px', color: '#0f172a' }}>{grp.name}</strong>
                                                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#e2e8f0', color: '#334155' }}>
                                                        {grp.scope === 'VENDOR' ? 'Boutique' : grp.scope === 'GLOBAL' ? 'Officiel' : 'Produit'}
                                                    </span>
                                                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: st.bg, color: st.color }}>
                                                        {grp.moderationStatus}
                                                    </span>
                                                    <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                        {grp.usageCount} produit(s)
                                                    </span>
                                                </div>
                                                <div style={{ fontSize: '12px', color: '#64748b' }}>
                                                    {grp.vendorName ? `Vendeur : ${grp.vendorName}` : 'Vendeur inconnu'}
                                                    {grp.sourceProductName ? ` • Produit : ${grp.sourceProductName}` : ''}
                                                </div>
                                            </div>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                                                <button
                                                    disabled={busyId === `g-loc-${grp.id}`}
                                                    onClick={() => {
                                                        const corrected = window.prompt('Nom corrigé :', grp.name);
                                                        if (corrected === null) return;
                                                        runMutation(
                                                            `g-loc-${grp.id}`,
                                                            `mutation($id: ID!, $scope: String!, $correctedName: String) { adminApproveOptionLocal(entityType: "GROUP", id: $id, scope: $scope, correctedName: $correctedName) }`,
                                                            { id: grp.id, scope: grp.scope === 'VENDOR' ? 'VENDOR' : 'PRODUCT', correctedName: corrected },
                                                            '✅ Groupe validé en local.',
                                                        );
                                                    }}
                                                    style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    ✓ Valider local
                                                </button>
                                                <button
                                                    disabled={busyId === `g-pro-${grp.id}`}
                                                    onClick={() => {
                                                        const corrected = window.prompt('Nom officiel global :', grp.name);
                                                        if (corrected === null) return;
                                                        runMutation(
                                                            `g-pro-${grp.id}`,
                                                            `mutation($id: ID!, $correctedName: String) { adminPromoteOptionToGlobal(entityType: "GROUP", id: $id, correctedName: $correctedName) }`,
                                                            { id: grp.id, correctedName: corrected },
                                                            '🌟 Groupe promu en Officiel Global.',
                                                        );
                                                    }}
                                                    style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', background: '#166534', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    ★ Promouvoir Officiel
                                                </button>
                                                <select
                                                    value={mergeTargetGroup[grp.id] || ''}
                                                    onChange={(e) => setMergeTargetGroup(prev => ({ ...prev, [grp.id]: e.target.value }))}
                                                    style={{ fontSize: '11px', padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                                >
                                                    <option value="">Fusionner vers officiel...</option>
                                                    {officialGroups.filter((og) => og.id !== grp.id).map((og) => (
                                                        <option key={og.id} value={og.id}>{og.name}</option>
                                                    ))}
                                                </select>
                                                {mergeTargetGroup[grp.id] && (
                                                    <button
                                                        disabled={busyId === `g-mrg-${grp.id}`}
                                                        onClick={() => runMutation(
                                                            `g-mrg-${grp.id}`,
                                                            `mutation($src: ID!, $tgt: ID!) { adminMergeOptionGroup(sourceGroupId: $src, targetGroupId: $tgt, addAlias: true) }`,
                                                            { src: grp.id, tgt: mergeTargetGroup[grp.id] },
                                                            '🔀 Groupe fusionné sans casser les variantes !',
                                                        )}
                                                        style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', background: '#0369a1', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                    >
                                                        Fusionner
                                                    </button>
                                                )}
                                                <button
                                                    disabled={busyId === `g-rej-${grp.id}`}
                                                    onClick={() => runMutation(
                                                        `g-rej-${grp.id}`,
                                                        `mutation($id: ID!) { adminRejectOptionGovernance(entityType: "GROUP", id: $id) }`,
                                                        { id: grp.id },
                                                        '❌ Groupe rejeté.',
                                                    )}
                                                    style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #fca5a5', background: '#fee2e2', color: '#991b1b', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    Rejeter
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* 2. Option Values */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                        <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                            Valeurs d&apos;options proposées / locales ({options.length})
                        </h3>
                        {options.length === 0 ? (
                            <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>Aucune valeur d&apos;option dans ce filtre.</p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                {options.map((opt) => {
                                    const st = statusBadgeStyle(opt.moderationStatus);
                                    const parentOfficial = officialGroups.find((og) => og.id === opt.groupId);
                                    const candidateTargets = (parentOfficial?.options || []).filter((o: any) => o.id !== opt.id && !String(o.id).startsWith('canon_'));
                                    return (
                                        <div key={opt.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                                                    <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>{opt.groupName} :</span>
                                                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{opt.name}</strong>
                                                    <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: st.bg, color: st.color }}>
                                                        {opt.moderationStatus}
                                                    </span>
                                                    <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                        {opt.usageCount} variante(s)
                                                    </span>
                                                </div>
                                                <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                    {opt.vendorName ? `Vendeur : ${opt.vendorName}` : 'Vendeur inconnu'}
                                                    {opt.sourceProductName ? ` • Produit : ${opt.sourceProductName}` : ''}
                                                </div>
                                            </div>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                                                <button
                                                    disabled={busyId === `o-loc-${opt.id}`}
                                                    onClick={() => {
                                                        const corrected = window.prompt('Corriger la valeur :', opt.name);
                                                        if (corrected === null) return;
                                                        runMutation(
                                                            `o-loc-${opt.id}`,
                                                            `mutation($id: ID!, $scope: String!, $correctedName: String) { adminApproveOptionLocal(entityType: "OPTION", id: $id, scope: $scope, correctedName: $correctedName) }`,
                                                            { id: opt.id, scope: opt.scope === 'VENDOR' ? 'VENDOR' : 'PRODUCT', correctedName: corrected },
                                                            '✅ Valeur validée en local.',
                                                        );
                                                    }}
                                                    style={{ padding: '4px 9px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    ✓ Local
                                                </button>
                                                <button
                                                    disabled={busyId === `o-pro-${opt.id}`}
                                                    onClick={() => {
                                                        const corrected = window.prompt('Nom officiel :', opt.name);
                                                        if (corrected === null) return;
                                                        runMutation(
                                                            `o-pro-${opt.id}`,
                                                            `mutation($id: ID!, $correctedName: String) { adminPromoteOptionToGlobal(entityType: "OPTION", id: $id, correctedName: $correctedName) }`,
                                                            { id: opt.id, correctedName: corrected },
                                                            '🌟 Valeur promue en Officiel.',
                                                        );
                                                    }}
                                                    style={{ padding: '4px 9px', borderRadius: '6px', border: 'none', background: '#166534', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    ★ Global
                                                </button>
                                                {candidateTargets.length > 0 && (
                                                    <>
                                                        <select
                                                            value={mergeTargetOption[opt.id] || ''}
                                                            onChange={(e) => setMergeTargetOption(prev => ({ ...prev, [opt.id]: e.target.value }))}
                                                            style={{ fontSize: '11px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                                        >
                                                            <option value="">Fusionner vers...</option>
                                                            {candidateTargets.map((co: any) => (
                                                                <option key={co.id} value={co.id}>{co.name}</option>
                                                            ))}
                                                        </select>
                                                        {mergeTargetOption[opt.id] && (
                                                            <button
                                                                disabled={busyId === `o-mrg-${opt.id}`}
                                                                onClick={() => runMutation(
                                                                    `o-mrg-${opt.id}`,
                                                                    `mutation($src: ID!, $tgt: ID!) { adminMergeOptionValue(sourceOptionId: $src, targetOptionId: $tgt, addAlias: true) }`,
                                                                    { src: opt.id, tgt: mergeTargetOption[opt.id] },
                                                                    '🔀 Valeur fusionnée !',
                                                                )}
                                                                style={{ padding: '4px 9px', borderRadius: '6px', border: 'none', background: '#0369a1', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                            >
                                                                OK
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                                <button
                                                    disabled={busyId === `o-rej-${opt.id}`}
                                                    onClick={() => runMutation(
                                                        `o-rej-${opt.id}`,
                                                        `mutation($id: ID!) { adminRejectOptionGovernance(entityType: "OPTION", id: $id) }`,
                                                        { id: opt.id },
                                                        '❌ Valeur rejetée.',
                                                    )}
                                                    style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #fca5a5', background: '#fee2e2', color: '#991b1b', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    Rejeter
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};
