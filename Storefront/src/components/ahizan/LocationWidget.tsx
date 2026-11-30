"use client";

import React, { useState, useEffect } from 'react';
import { MapPin, Navigation, Search, Check, Loader2, Landmark, ChevronDown } from 'lucide-react';
import { getShopApiUrl } from '@/lib/vendure/api-utils';
import { toast } from 'sonner';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";

export interface LocationData {
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    type: 'MARKET' | 'NEIGHBORHOOD' | 'COMMUNE' | 'GPS';
}

const getDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3; // meters
    const phi1 = (lat1 * Math.PI) / 180;
    const phi2 = (lat2 * Math.PI) / 180;
    const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
    const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

    const a =
        Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
        Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
};

import { useLocation, BENIN_MAJOR_CITIES } from '@/contexts/location-context';

export function LocationWidget({ variant = 'desktop' }: { variant?: 'desktop' | 'mobile' }) {
    const {
        selectedLocation,
        hasUserChosenLocation,
        markets,
        neighborhoods,
        cities = [],
        loading,
        gpsLoading,
        gpsPermission,
        selectLocation,
        clearLocation,
        useGps,
    } = useLocation();

    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [dynamicResults, setDynamicResults] = useState<any[]>([]);
    const [searching, setSearching] = useState(false);

    useEffect(() => {
        const query = searchTerm.trim();
        if (query.length < 2) {
            setDynamicResults([]);
            return;
        }
        const timer = setTimeout(async () => {
            try {
                setSearching(true);
                const res = await fetch(getShopApiUrl(), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        query: `
                            query SearchAddr($q: String!) {
                                searchAddress(query: $q) {
                                    displayName
                                    formattedAddress
                                    latitude
                                    longitude
                                    commune
                                    neighborhood
                                    geoZoneId
                                }
                            }
                        `,
                        variables: { q: query }
                    })
                });
                const data = await res.json();
                setDynamicResults((data?.data?.searchAddress || []).slice(0, 15));
            } catch (e) {
                // Ignore silent search errors
            } finally {
                setSearching(false);
            }
        }, 250);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const handleTriggerClick = () => {
        setIsOpen(true);
    };

    const filteredCities = (cities || []).filter(c =>
        c.name.toLowerCase().includes(searchTerm.toLowerCase())
    ).slice(0, 15);
    const filteredMarkets = (markets || []).filter(m =>
        m.name.toLowerCase().includes(searchTerm.toLowerCase())
    ).slice(0, 15);
    const filteredNeighborhoods = (neighborhoods || []).filter(n =>
        n.name.toLowerCase().includes(searchTerm.toLowerCase())
    ).slice(0, 15);

    const isMobile = variant === 'mobile';

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <button
                    onClick={handleTriggerClick}
                    disabled={gpsLoading}
                    title={selectedLocation ? selectedLocation.name : 'Cotonou'}
                    className={isMobile
                        ? "flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 hover:border-primary/60 transition-all text-slate-700 dark:text-slate-200 focus:outline-none disabled:opacity-70 cursor-pointer overflow-hidden shrink min-w-0 max-w-[85px] sm:max-w-[125px]"
                        : "flex items-center gap-1.5 px-3 py-1 rounded-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-primary/60 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-all text-slate-700 dark:text-slate-200 focus:outline-none disabled:opacity-70 max-w-[145px] min-h-[34px] leading-tight overflow-hidden flex-shrink-0 cursor-pointer"
                    }
                >
                    {gpsLoading ? (
                        <div className="flex items-center gap-1">
                            <span className="w-2.5 h-2.5 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
                            <span className="text-[10px] font-semibold truncate hidden min-[340px]:inline-block">Loc...</span>
                        </div>
                    ) : (
                        isMobile ? (
                            <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                                <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
                                <span 
                                    className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 truncate whitespace-nowrap overflow-hidden text-ellipsis min-w-0 max-w-[48px] sm:max-w-[75px] leading-none hidden min-[330px]:inline-block"
                                    title={selectedLocation ? selectedLocation.name : 'Cotonou'}
                                >
                                    {selectedLocation ? selectedLocation.name : 'Cotonou'}
                                </span>
                            </div>
                        ) : (
                            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                                <MapPin className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate whitespace-nowrap overflow-hidden text-ellipsis max-w-[95px] text-left">
                                    {selectedLocation ? selectedLocation.name : 'Cotonou'}
                                </span>
                            </div>
                        )
                    )}
                </button>
            </DialogTrigger>
            
            <DialogContent className="max-w-md w-full p-6 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl shadow-2xl z-[99999] font-sans">
                <DialogHeader className="mb-4">
                    <DialogTitle className="text-lg font-black text-slate-950 dark:text-white uppercase tracking-tight flex items-center gap-2">
                        📍 Localisation de Livraison
                    </DialogTitle>
                </DialogHeader>

                <div className="flex flex-col gap-4">
                    {/* GPS Button */}
                    <button
                        onClick={async () => { await useGps(); setIsOpen(false); }}
                        disabled={gpsLoading}
                        className="w-full flex items-center justify-center gap-2.5 py-3.5 bg-primary text-white font-extrabold rounded-2xl shadow-lg shadow-primary/20 hover:bg-primary/95 hover:shadow-primary/30 transition-all text-sm disabled:opacity-85 cursor-pointer"
                    >
                        {gpsLoading ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>Détection en cours...</span>
                            </>
                        ) : (
                            <>
                                <Navigation className="w-4 h-4 fill-white" />
                                <span>Utiliser ma position actuelle</span>
                            </>
                        )}
                    </button>

                    {/* Quick Benin Cities (1 Tap) */}
                    <div>
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5">
                            Grandes Villes (1 clic)
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                            {BENIN_MAJOR_CITIES.map(city => {
                                const isCurrent = hasUserChosenLocation && selectedLocation?.name?.toLowerCase() === city.name.toLowerCase();
                                return (
                                    <button
                                        key={city.id}
                                        type="button"
                                        onClick={() => {
                                            selectLocation(city);
                                            setIsOpen(false);
                                        }}
                                        className={`px-2 py-2 rounded-xl border text-xs font-bold transition-all text-center truncate cursor-pointer ${
                                            isCurrent
                                                ? 'border-primary bg-primary/10 text-primary font-black shadow-sm'
                                                : 'border-slate-200 dark:border-slate-700 hover:border-primary/50 text-slate-700 dark:text-slate-300'
                                        }`}
                                    >
                                        {city.name}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Search Field */}
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                            type="text"
                            placeholder="Rechercher une ville, un marché ou quartier..."
                            className="w-full pl-10 pr-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary transition-all"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>

                    {/* List */}
                    <div className="flex flex-col gap-3 max-h-[300px] overflow-y-auto pr-1">
                        {loading ? (
                            <div className="flex flex-col items-center justify-center py-10 gap-2">
                                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                                <span className="text-xs text-slate-400 font-semibold">Chargement des zones...</span>
                            </div>
                        ) : (
                            <>
                                {searching && (
                                    <div className="flex items-center justify-center py-4 gap-2">
                                        <Loader2 className="w-4 h-4 animate-spin text-primary" />
                                        <span className="text-xs text-slate-400 font-semibold">Recherche en cours...</span>
                                    </div>
                                )}

                                {/* Dynamic Address / Neighborhood Results */}
                                {dynamicResults.length > 0 && (
                                    <div>
                                        <h4 className="text-[10px] uppercase font-black tracking-widest text-emerald-600 px-2.5 mb-1.5 flex items-center gap-1">
                                            <span>📍</span> Résultats trouvés ({dynamicResults.length})
                                        </h4>
                                        {dynamicResults.map((addr, idx) => (
                                            <button
                                                key={`addr_${idx}`}
                                                onClick={() => {
                                                    selectLocation({
                                                        id: addr.geoZoneId || `addr_${idx}`,
                                                        name: addr.displayName || addr.neighborhood || addr.commune,
                                                        latitude: Number(addr.latitude || 6.3654),
                                                        longitude: Number(addr.longitude || 2.4183),
                                                        type: 'NEIGHBORHOOD',
                                                        commune: addr.commune || 'Bénin',
                                                        neighborhood: addr.neighborhood || addr.displayName,
                                                        geoZoneId: addr.geoZoneId ? String(addr.geoZoneId) : undefined
                                                    });
                                                    setIsOpen(false);
                                                }}
                                                className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 text-left text-sm transition-colors text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                                            >
                                                <span className="flex items-center gap-2">
                                                    <MapPin className="w-4 h-4 text-emerald-600 font-black" />
                                                    <span>{addr.displayName || addr.formattedAddress}</span>
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                                {/* Villes / Communes Category */}
                                {filteredCities.length > 0 && (
                                    <div>
                                        <h4 className="text-[10px] uppercase font-black tracking-widest text-primary px-2.5 mb-1.5 flex items-center gap-1">
                                            <span>🏙️</span> Villes & Communes
                                        </h4>
                                        {filteredCities.map(c => {
                                            const isSelected = (selectedLocation?.type === 'COMMUNE' || selectedLocation?.type === 'NEIGHBORHOOD') && (selectedLocation.id === String(c.id) || selectedLocation.commune === c.name);
                                            return (
                                                <button
                                                    key={c.id}
                                                    onClick={() => { 
                                                        selectLocation({ 
                                                            id: String(c.id), 
                                                            name: c.name, 
                                                            latitude: Number(c.centerLatitude || 6.3654), 
                                                            longitude: Number(c.centerLongitude || 2.4183), 
                                                            type: 'COMMUNE',
                                                            commune: c.name,
                                                            geoZoneId: String(c.id)
                                                        }); 
                                                        setIsOpen(false); 
                                                    }}
                                                    className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left text-sm transition-colors text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                                                >
                                                    <span className="flex items-center gap-2">
                                                        <MapPin className="w-4 h-4 text-primary font-black" />
                                                        {c.name}
                                                    </span>
                                                    {isSelected && <Check className="w-4 h-4 text-emerald-600 font-bold" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Neighborhoods & Arrondissements Category */}
                                {filteredNeighborhoods.length > 0 && (
                                    <div>
                                        <h4 className="text-[10px] uppercase font-black tracking-widest text-slate-400 px-2.5 mb-1.5 flex items-center gap-1">
                                            <span>📍</span> Quartiers & Arrondissements
                                        </h4>
                                        {filteredNeighborhoods.map(n => {
                                            const isSelected = selectedLocation?.type === 'NEIGHBORHOOD' && (selectedLocation.id === String(n.id) || selectedLocation.name === n.name);
                                            return (
                                                <button
                                                    key={n.id}
                                                    onClick={() => { 
                                                        selectLocation({ 
                                                            id: String(n.id), 
                                                            name: n.name, 
                                                            latitude: Number(n.centerLatitude || 6.3654), 
                                                            longitude: Number(n.centerLongitude || 2.4183), 
                                                            type: 'NEIGHBORHOOD',
                                                            commune: n.commune || n.parent?.name || 'Cotonou',
                                                            neighborhood: n.name,
                                                            geoZoneId: String(n.id)
                                                        }); 
                                                        setIsOpen(false); 
                                                    }}
                                                    className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left text-sm transition-colors text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                                                >
                                                    <span className="flex items-center gap-2">
                                                        <MapPin className="w-4 h-4 text-slate-400 opacity-80" />
                                                        {n.name}
                                                    </span>
                                                    {isSelected && <Check className="w-4 h-4 text-emerald-600 font-bold" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Markets Category */}
                                {filteredMarkets.length > 0 && (
                                    <div>
                                        <h4 className="text-[10px] uppercase font-black tracking-widest text-slate-400 px-2.5 mb-1.5 flex items-center gap-1">
                                            <span>🛍️</span> Marchés
                                        </h4>
                                        {filteredMarkets.map(m => {
                                            const isSelected = selectedLocation?.type === 'MARKET' && (selectedLocation.id === String(m.id) || selectedLocation.marketId === String(m.id));
                                            return (
                                                <button
                                                    key={m.id}
                                                    onClick={() => { 
                                                        selectLocation({ 
                                                            id: String(m.id), 
                                                            name: m.name, 
                                                            latitude: Number(m.centerLatitude || 6.367), 
                                                            longitude: Number(m.centerLongitude || 2.44), 
                                                            type: 'MARKET',
                                                            marketId: String(m.id),
                                                            marketName: m.name,
                                                            commune: m.geoZone?.name || 'Cotonou',
                                                            geoZoneId: m.geoZone?.id ? String(m.geoZone.id) : undefined
                                                        }); 
                                                        setIsOpen(false); 
                                                    }}
                                                    className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left text-sm transition-colors text-slate-700 dark:text-slate-300 font-bold cursor-pointer"
                                                >
                                                    <span className="flex items-center gap-2">
                                                        <Landmark className="w-4 h-4 text-amber-600 opacity-80" />
                                                        {m.name}
                                                    </span>
                                                    {isSelected && <Check className="w-4 h-4 text-emerald-600 font-bold" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                {filteredCities.length === 0 && filteredMarkets.length === 0 && filteredNeighborhoods.length === 0 && (
                                    <div className="text-center py-8">
                                        <p className="text-xs text-slate-400 font-medium">Aucune ville, quartier ni marché correspondant.</p>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Clear / Reset Position */}
                    {selectedLocation && (
                        <button
                            onClick={() => { clearLocation(); setIsOpen(false); }}
                            className="text-xs font-bold text-slate-400 hover:text-primary transition-colors text-center py-2 mt-2"
                        >
                            Réinitialiser la position
                        </button>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
