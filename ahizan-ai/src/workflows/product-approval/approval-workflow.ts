import { generateObject, generateText } from 'ai';
import { ToolRegistry } from '../../tools/registry';
import { RequestContext } from '../../tools/types';
import { 
  ProductApprovalAnalysis, 
  ProposedOfficialProduct, 
  DuplicateMatchInfo, 
  QualityScoreAudit,
  SuggestedOfficialImage,
  TechnicalSpec,
  OptionGroupSuggestion,
  VariantSuggestion,
  proposedOfficialProductSchema 
} from '../../agents/super-admin/schemas';
import { modelGateway } from '../../gateway/model-provider';
import { fetchRealProductImages } from '../../tools/products/image-sourcing';

export class ProductApprovalWorkflow {
  private analysisCache = new Map<string, { expiresAt: number; data: ProductApprovalAnalysis }>();
  constructor(private toolRegistry: ToolRegistry) {}

  private resolveAssetUrl(rawUrl: string): string {
    if (!rawUrl) return '';
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      return rawUrl;
    }
    const publicBase = process.env.PUBLIC_ASSET_BASE_URL || 'https://api.ahizan.com';
    return `${publicBase.replace(/\/$/, '')}/${rawUrl.replace(/^\//, '')}`;
  }

  private resolveInternalAssetUrl(rawUrl: string): string {
    if (!rawUrl) return '';
    const internalBase = process.env.VENDURE_ADMIN_API_URL 
      ? process.env.VENDURE_ADMIN_API_URL.replace(/\/admin-api\/?$/, '')
      : 'http://ahizan_backend:3000';
    
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      try {
        const u = new URL(rawUrl);
        if (u.hostname.includes('ahizan.com') || u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
          return `${internalBase}${u.pathname}${u.search}`;
        }
      } catch {}
      return rawUrl;
    }
    return `${internalBase.replace(/\/$/, '')}/${rawUrl.replace(/^\//, '')}`;
  }

  async analyze(
    productId: string,
    context?: RequestContext,
    options?: { forcedMode?: 'AUTO' | 'VISUAL_TRUTH' | 'SELLER_CLAIM' | 'RAW_SUBMISSION' | 'CUSTOM'; customQuery?: string }
  ): Promise<ProductApprovalAnalysis> {
    // 1. Load raw product details from Vendure
    const product = await this.toolRegistry.execute('getProductDetails', { productId }, context);
    if (!product || product.error) {
      throw new Error(product?.error || `Impossible de charger le produit #${productId}`);
    }

    const useCache = !options?.customQuery && (!options?.forcedMode || options.forcedMode === 'AUTO');
    const cacheKey = `${productId}:${product.updatedAt || product.name || ''}`;
    if (useCache) {
      const cached = this.analysisCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }
    }

    const rawName = (options?.customQuery && options.customQuery.trim().length > 2) ? options.customQuery.trim() : (product.name || '').trim();
    const rawDesc = (product.description || '').replace(/<[^>]*>/g, '').trim();
    const assets: any[] = product.assets || (product.featuredAsset ? [product.featuredAsset] : []);
    const assetsCount = assets.length;
    const variantsCount = product.variants?.length || 0;
    const mainVariant = product.variants?.[0];
    const sellerPrice = mainVariant?.price || 0;

    // Build complete list of seller-submitted variants for visual & commercial verification
    const sellerVariants = (product.variants || []).map((v: any) => ({
      id: String(v.id),
      name: v.name || rawName,
      sku: v.sku || undefined,
      price: Number(v.price || 0),
      stockOnHand: Number(v.stockOnHand ?? 0),
      imageUrl: v.featuredAsset?.preview ? this.resolveAssetUrl(v.featuredAsset.preview) : (assets[0]?.preview ? this.resolveAssetUrl(assets[0].preview) : undefined),
      options: (v.options || []).map((o: any) => ({
        groupName: o.group?.name || o.group?.code || 'Option',
        value: o.name || o.code || '',
      })),
    }));

    const titleWords = rawName.split(/\s+/).filter((w: string) => w.length > 1);
    const brandGuess = titleWords[0] || 'Marque';
    const modelGuess = titleWords.slice(1, 4).join(' ') || rawName;

    // 3. Quality score engine (0 to 100)
    let score = 0;
    const missingElements: string[] = [];
    const strengths: string[] = [];

    if (rawName.length >= 10) {
      score += 20;
      strengths.push('Titre suffisamment informatif (≥ 10 caractères)');
    } else {
      missingElements.push('Titre trop court ou imprécis');
    }

    if (rawDesc.length >= 80) {
      score += 25;
      strengths.push('Description détaillée fournie');
    } else if (rawDesc.length >= 30) {
      score += 15;
      missingElements.push('Description sommaire, enrichissement recommandé');
    } else {
      missingElements.push('Description absente ou très incomplète');
    }

    if (assetsCount >= 3) {
      score += 25;
      strengths.push('Pack photo complet (≥ 3 visuels)');
    } else if (assetsCount >= 1) {
      score += 15;
      missingElements.push('Une seule photo disponible (3 recommandées)');
    } else {
      missingElements.push('Aucun visuel associé au produit');
    }

    if (variantsCount >= 1) {
      score += 15;
      strengths.push('Au moins une déclinaison marchande valide');
    } else {
      missingElements.push('Aucune déclinaison marchande configurée');
    }

    if (product.collections && product.collections.length > 0) {
      score += 15;
      strengths.push(`Catégorisation définie (${product.collections[0].name})`);
    } else {
      missingElements.push('Aucune catégorie/collection associée');
    }

    const canPublish = score >= 50;
    let ratingLabel = 'Qualité insuffisante (< 50%)';
    if (score >= 75) ratingLabel = 'Excellente qualité (≥ 75%)';
    else if (score >= 50) ratingLabel = 'Qualité acceptable pour publication (50-74%)';

    const qualityScore: QualityScoreAudit = {
      score,
      ratingLabel,
      canPublish,
      missingElements,
      strengths
    };

    // 4. Baseline heuristic for Master Product (never use __root_collection__ / ID 1)
    const cleanedTitle = `${brandGuess} ${modelGuess}`.replace(/\s+/g, ' ').trim();
    const validProductCollections = (product.collections || []).filter(
      (c: any) => c && c.name !== '__root_collection__' && c.slug !== '__root_collection__' && String(c.id) !== '1'
    );
    const collectionName = validProductCollections[0]?.name || '';
    const collectionId = validProductCollections[0]?.id ? String(validProductCollections[0].id) : '';

    // Détection basique heuristique anti-spam (ex: "laissez moi", "test", "...", vide)
    const isNonsenseText = /^(laissez\s*moi|test|azerty|asdf|produit\s*test|non|rien|\.{2,}|x{3,})$/i.test(rawName) || rawName.length < 3;

    let detectedColor = 'Standard';
    if (/noir|black|sombre/i.test(rawName)) detectedColor = 'Noir';
    else if (/or|gold|dore/i.test(rawName)) detectedColor = 'Or';
    else if (/bleu|blue/i.test(rawName)) detectedColor = 'Bleu';
    else if (/rouge|red/i.test(rawName)) detectedColor = 'Rouge';
    else if (/blanc|white/i.test(rawName)) detectedColor = 'Blanc';
    else if (/argent|silver|gris|grey/i.test(rawName)) detectedColor = 'Argent';

    const defaultDescriptionHtml = `<h3>Présentation du ${cleanedTitle}</h3>
<p>${cleanedTitle} allie design soigné, performances optimales et fiabilité certifiée. Idéal pour un usage quotidien au Bénin avec une garantie de conformité Ahizan Marketplace.</p>

<h3>Points Forts et Caractéristiques</h3>
<ul>
  <li><strong>Marque :</strong> ${brandGuess} d'origine certifiée.</li>
  <li><strong>Conception :</strong> Finition robuste et prise en main ergonomique.</li>
  <li><strong>Compatibilité & Fiabilité :</strong> Répond aux exigences de qualité strictes de la marketplace.</li>
  <li><strong>Garantie Ahizan :</strong> Service client dédié et livraison sécurisée à Cotonou et partout au Bénin.</li>
</ul>

<p><strong>Contenu du coffret :</strong> ${cleanedTitle} et accessoires de base constructeur.</p>`;

    let proposedOfficialProduct: ProposedOfficialProduct = {
      isValidSubmission: !isNonsenseText,
      rejectionCategory: isNonsenseText ? 'NONSENSE_SPAM' : 'NONE',
      rejectionSuggestedMessage: isNonsenseText
        ? `Votre proposition "${rawName}" ne correspond à aucun article commercial identifiable sur Ahizan. Merci de soumettre un titre clair et une photo authentique de votre article.`
        : undefined,
      name: cleanedTitle.length > 5 ? cleanedTitle : rawName,
      brand: brandGuess,
      model: modelGuess,
      shortDescription: product.customFields?.shortDescription || `${cleanedTitle} original certifié pour la vente sur Ahizan Marketplace.`,
      description: rawDesc && rawDesc.length > 50 ? `<p>${rawDesc}</p>\n${defaultDescriptionHtml}` : defaultDescriptionHtml,
      seoTitle: `${cleanedTitle} au meilleur prix | Ahizan Bénin`,
      seoDescription: `Achetez ${cleanedTitle} en ligne sur Ahizan. Livraison rapide à Cotonou et partout au Bénin. Paiement sécurisé et garantie retour.`,
      categoryName: collectionName,
      collectionId,
      truthScore: isNonsenseText ? 15 : 85,
      truthLevel: isNonsenseText ? 'SUSPICIOUS' : 'HIGH',
      truthRationale: isNonsenseText 
        ? 'Le texte soumis est incohérent ou assimilé à un test / spam sans correspondance commerciale.'
        : 'Proposition normalisée avec succès pour le catalogue officiel central Ahizan.',
      visualOcrInsights: {
        detectedBrand: brandGuess,
        detectedModel: modelGuess,
        detectedColor,
        imageQualityRating: assetsCount > 0 ? 'GOOD' : 'NO_IMAGE',
      },
      technicalSpecs: [
        { key: 'Marque', value: brandGuess, facetKey: 'brand' },
        { key: 'Modèle', value: modelGuess, facetKey: 'model' },
        { key: 'Authenticité', value: '100% Produit Certifié', facetKey: 'authenticity' },
        { key: 'Garantie', value: 'Garantie Ahizan Bénin', facetKey: 'warranty' },
      ],
      suggestedOfficialImages: assets.map((a: any, idx: number) => ({
        id: String(a.id || idx + 1),
        url: this.resolveAssetUrl(a.preview),
        previewUrl: this.resolveAssetUrl(a.preview),
        label: idx === 0 ? `Photo vendeur principale` : `Photo secondaire #${idx + 1}`,
        isPrimary: idx === 0,
        source: 'Photo Vendeur Certifiée',
        variantOptionValue: detectedColor !== 'Standard' ? detectedColor : undefined,
        imageType: idx === 0 ? 'MAIN_WHITE_BG' : 'BACK',
      }))
    };

    const detectedContradictions: any[] = [];
    let aiStatus: 'OK' | 'NO_CREDITS' | 'ERROR' = 'OK';
    let aiErrorMessage: string | undefined;
    let preCandidates: any[] = [];

    // 4.b LLM Multimodal Analysis & Structured Generation
    try {
      const model = modelGateway.getModel();

      // Préparation des visuels pour le LLM (téléchargement buffer local sécurisé pour OCR & vision)
      const imageParts = (await Promise.all(
        assets.slice(0, 1).map(async (asset) => {
          if (!asset.preview) return null;
          const fullUrl = this.resolveInternalAssetUrl(asset.preview);
          if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) return null;
          try {
            const imgRes = await fetch(fullUrl, { signal: AbortSignal.timeout(3500) });
            if (imgRes.ok) {
              return { type: 'image' as const, image: Buffer.from(await imgRes.arrayBuffer()) };
            }
          } catch (imgErr: any) {
            console.warn('[ProductApprovalWorkflow] Failed to fetch image asset for OCR:', fullUrl, imgErr.message);
          }
          return null;
        })
      )).filter((x): x is { type: 'image'; image: Buffer } => x !== null);

      // Récupération des collections existantes, des Option Groups globaux et des candidats officiels proches
      let availableCollections: Array<{ id: string; name: string; parent?: { id: string; name: string } }> = [];
      let globalOptionGroups: Array<{ id: string; code: string; name: string; options: Array<{ id: string; code: string; name: string }> }> = [];
      try {
        const [colsRes, ogRes, candRes] = await Promise.all([
          this.toolRegistry.execute('listCollections', { take: 200 }, context).catch(() => []),
          this.toolRegistry.execute('getGlobalOptionGroups', {}, context).catch(() => []),
          this.toolRegistry.execute('findPotentialDuplicates', { query: rawName, brand: brandGuess, excludeId: productId }, context).catch(() => ({ duplicates: [] })),
        ]);
        if (Array.isArray(colsRes)) availableCollections = colsRes;
        if (Array.isArray(ogRes)) globalOptionGroups = ogRes;
        preCandidates = (candRes?.duplicates || []).slice(0, 6);
      } catch {}

      const labeledCandidateImageParts: Array<{ type: 'text'; text: string } | { type: 'image'; image: Buffer }> = [];
      const fetchedCand = await Promise.all(
        preCandidates.slice(0, 2).map(async (cand) => {
          if (!cand.featuredAssetPreview) return null;
          const candUrl = this.resolveInternalAssetUrl(cand.featuredAssetPreview);
          if (!candUrl.startsWith('http://') && !candUrl.startsWith('https://')) return null;
          try {
            const r = await fetch(candUrl, { signal: AbortSignal.timeout(2500) });
            if (r.ok) {
              return { cand, buf: Buffer.from(await r.arrayBuffer()) };
            }
          } catch {}
          return null;
        })
      );
      for (const item of fetchedCand) {
        if (!item) continue;
        labeledCandidateImageParts.push({
          type: 'text',
          text: `PHOTO DU CANDIDAT EXISTANT [ProdID: "${item.cand.id}"] ("${item.cand.name}") :`,
        });
        labeledCandidateImageParts.push({ type: 'image', image: item.buf });
      }

      const candidatesSummary = preCandidates.length > 0
        ? preCandidates.map((c: any) => {
            const varsTxt = (c.variants || []).map((v: any) =>
              `[VarID:${v.id}] "${v.name}" (${(v.options || []).map((o: any) => `${o.groupName}=${o.value}`).join(', ') || 'standard'})`
            ).join(' | ');
            return `- [ProdID: "${c.id}"] "${c.name}" | Variantes existantes: ${varsTxt || 'aucune'}`;
          }).join('\n')
        : 'Aucun candidat proche trouvé par mots-clés';

      const titleTokens = `${rawName} ${rawDesc} ${collectionName}`
        .toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 3);
      const selectedCols: typeof availableCollections = [];
      const seenColIds = new Set<string>();
      const pushCol = (c: any) => {
        if (!c || seenColIds.has(String(c.id)) || c.name === '__root_collection__') return;
        seenColIds.add(String(c.id));
        selectedCols.push(c);
      };
      for (const c of availableCollections) {
        if (String(c.id) === String(collectionId)) {
          pushCol(c);
          if (c.parent?.id) pushCol(availableCollections.find(p => String(p.id) === String(c.parent?.id)));
        }
      }
      for (const c of availableCollections) {
        if (selectedCols.length >= 25) break;
        const normName = `${c.name} ${c.parent?.name || ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (titleTokens.some(tok => normName.includes(tok))) pushCol(c);
      }
      for (const c of availableCollections) {
        if (selectedCols.length >= 35) break;
        if (!c.parent || c.parent.name === '__root_collection__') pushCol(c);
      }

      const collectionsSummary = (selectedCols.length > 0 ? selectedCols : availableCollections.slice(0, 35))
        .map(c => {
          const parentLabel = c.parent?.name && c.parent.name !== '__root_collection__' ? `${c.parent.name} > ` : '';
          return `[ID: "${c.id}"] "${parentLabel}${c.name}"`;
        })
        .join('\n');

      const optionGroupsSummary = globalOptionGroups
        .map(g => `[ID: "${g.id}"] "${g.name}" -> valeurs existantes: ${(g.options || []).map(o => o.name).join(', ') || 'aucune'}`)
        .join('\n');

      const sellerVariantsSummary = sellerVariants.length > 0
        ? sellerVariants.map((v: any, idx: number) =>
            `  ${idx + 1}. "${v.name}" | Prix: ${v.price} FCFA | Stock: ${v.stockOnHand} | Options: ${(v.options || []).map((o: any) => `${o.groupName}=${o.value}`).join(', ') || 'aucune'}`
          ).join('\n')
        : '  Aucune variante spécifique déclarée';

      const promptInstructions = `Tu es l'Inspecteur Qualité & Expert Catalogue d'Ahizan Marketplace au Bénin.

MISSION : NORMALISER LA FICHE OFFICIELLE DU PRODUIT MAÎTRE.

1. OBSERVATION VISUELLE & OCR :
   - Analyse chaque image : lis marque, modèle exact, couleur, capacité, texte sur l'emballage.
   - Renseigne 'visualOcrInsights' et 'truthScore' (0-100).

2. TITRE DU PRODUIT MAÎTRE ('name') :
   - Titre e-commerce complet, clair et vendeur : [Type de produit] [Marque] [Modèle] [Spécifications majeures].
   - Ne restreins pas le titre à une seule couleur/taille s'il y a plusieurs variantes.

3. COLLECTIONS ('collectionId', 'collectionIds', 'categoryName') :
   - Choisis la ou les collections les plus pertinentes dans cette liste officielle (N'INVENTE JAMAIS d'ID, n'utilise JAMAIS "__root_collection__") :
${collectionsSummary || 'Aucune collection récupérée'}
   - Renseigne 'collectionId' avec l'ID principal choisi, 'collectionIds' avec tous les IDs pertinents, et 'categoryName' avec le nom exact.

4. OPTION GROUPS ('optionGroups') — TRÈS IMPORTANT :
   - Voici les Option Groups déjà existants sur Ahizan :
${optionGroupsSummary || 'Aucun groupe existant'}
   - Analyse les variantes soumises par le vendeur et le type de produit.
   - Choisis EN PRIORITÉ parmi ces Option Groups existants (renseigne 'existingGroupId', 'isNewGroup': false, et les 'values' pertinentes ; si une valeur manque dans le groupe existant, mets-la dans 'newValues').
   - UNIQUEMENT si aucun groupe existant ne convient, propose un nouveau groupe avec 'isNewGroup': true et ses 'values'.
   - Si le produit n'a pas de déclinaison (produit simple unique), laisse 'optionGroups' vide [].

5. DESCRIPTION HTML ('description') & DESCRIPTION COURTE ('shortDescription') :
   - Rédige une description claire et structurée en HTML propre (<h3>, <p>, <ul>, <li>, <strong>).
   - Rédige une 'shortDescription' optimisée SEO (120-160 caractères).

6. DÉTECTION DE PRODUIT EXISTANT OU NOUVELLE VARIANTE ('matchedExistingProductId', 'matchRelationType', 'matchedTargetVariantId', 'suggestedNewVariantOptions') :
   - Voici les fiches officielles existantes potentiellement proches (et leurs variantes) :
${candidatesSummary}
   - Compare le produit vendeur (titre ET photo) avec ces fiches :
     * 'EXACT_VARIANT' : même produit ET même déclinaison qu'une variante existante (renseigne 'matchedExistingProductId' et 'matchedTargetVariantId').
     * 'NEW_VARIANT' : même modèle/fiche de base (ex: même modèle de sandales ou téléphone), mais une nouvelle déclinaison (ex: autre couleur/pointure/capacité). Renseigne 'matchedExistingProductId' et 'suggestedNewVariantOptions' (ex: [{"groupName":"Couleur","valueName":"Noir"}]).
     * 'NONE' : produit différent, nouvelle fiche à créer.

DONNÉES SOUMISES PAR LE VENDEUR :
- Titre Vendeur : "${rawName}"
- Description Vendeur : "${rawDesc}"
- Prix Proposé : ${sellerPrice} FCFA
- Catégorie Initiale : "${collectionName || 'Non classée'}"
- Photos fournies : ${assetsCount}
- Variantes déclarées par le vendeur :
${sellerVariantsSummary}`;

      const content: Array<any> = [
        { type: 'text', text: promptInstructions },
        ...(imageParts.length > 0 ? [{ type: 'text', text: 'PHOTOS DU PRODUIT SOUMIS PAR LE VENDEUR :' }, ...imageParts] : []),
        ...labeledCandidateImageParts,
      ];

      const tryGenerate = async (targetModel: any, timeoutMs: number) =>
        generateObject({
          model: targetModel,
          schema: proposedOfficialProductSchema,
          temperature: 0,
          abortSignal: AbortSignal.timeout(timeoutMs),
          messages: [{ role: 'user', content }],
        });

      let llmResult: any;
      try {
        llmResult = await tryGenerate(model, 70000);
      } catch (primaryErr: any) {
        console.warn('[ProductApprovalWorkflow] Primary model failed, trying fast fallback:', primaryErr?.message || primaryErr);
        const fallbackIds = ['gemini-3.5-flash-lite', 'gemma-4-26b-a4b-it'];
        let lastErr = primaryErr;
        for (const fbId of fallbackIds) {
          try {
            llmResult = await tryGenerate(modelGateway.getModel(fbId), 45000);
            lastErr = null;
            break;
          } catch (fbErr: any) {
            lastErr = fbErr;
          }
        }
        if (lastErr) throw lastErr;
      }

      if (llmResult.object) {
        const enriched = llmResult.object;
        const safeCollectionId = enriched.collectionId && String(enriched.collectionId) !== '1'
          ? String(enriched.collectionId)
          : collectionId;
        const safeCollectionIds = (enriched.collectionIds || []).filter((cid: string) => String(cid) !== '1');
        if (safeCollectionId && !safeCollectionIds.includes(safeCollectionId)) {
          safeCollectionIds.unshift(safeCollectionId);
        }

        proposedOfficialProduct = {
          ...proposedOfficialProduct,
          ...enriched,
          name: (enriched.name && enriched.name.trim().length >= 6) ? enriched.name.trim() : proposedOfficialProduct.name,
          categoryName: enriched.categoryName && enriched.categoryName !== '__root_collection__' ? enriched.categoryName : collectionName,
          collectionId: safeCollectionId,
          collectionIds: safeCollectionIds,
          description: enriched.description || defaultDescriptionHtml,
        };
      }
    } catch (e: any) {
      const msg = String(e?.message || e || 'Erreur inconnue');
      const isNoCredits = /quota|credit|insufficient|billing|429|402|resource_exhausted|rate.?limit|exceeded/i.test(msg);
      aiStatus = isNoCredits ? 'NO_CREDITS' : 'ERROR';
      aiErrorMessage = isNoCredits
        ? 'Crédits ou quota IA épuisés. Les champs affichés sont uniquement les données de base du vendeur.'
        : `Le moteur IA n'a pas pu répondre (${msg.slice(0, 140)}). Vérifiez la configuration IA.`;
      console.warn('[ProductApprovalWorkflow] LLM analysis failed:', aiStatus, msg);
    }

    // 4.c Contradiction & Visual Anomaly Detection Engine
    const visualBrand = (proposedOfficialProduct.visualOcrInsights?.detectedBrand && proposedOfficialProduct.visualOcrInsights.detectedBrand !== 'null')
      ? proposedOfficialProduct.visualOcrInsights.detectedBrand
      : (proposedOfficialProduct.brand || brandGuess);
    const visualModel = (proposedOfficialProduct.visualOcrInsights?.detectedModel && proposedOfficialProduct.visualOcrInsights.detectedModel !== 'null')
      ? proposedOfficialProduct.visualOcrInsights.detectedModel
      : (proposedOfficialProduct.model || modelGuess);
    const visualColor = (proposedOfficialProduct.visualOcrInsights?.detectedColor && proposedOfficialProduct.visualOcrInsights.detectedColor !== 'null')
      ? proposedOfficialProduct.visualOcrInsights.detectedColor
      : detectedColor;

    const sellerBrandLower = brandGuess.toLowerCase();
    const visualBrandLower = visualBrand.toLowerCase();
    const isBrandConflict = visualBrandLower.length > 2 && sellerBrandLower.length > 2 && !visualBrandLower.includes(sellerBrandLower) && !sellerBrandLower.includes(visualBrandLower);

    if (isBrandConflict) {
      detectedContradictions.push({
        field: 'Marque & Identité',
        sellerValue: brandGuess,
        visualValue: visualBrand,
        explanation: `Le vendeur a déclaré la marque "${brandGuess}", mais le visuel inspecté correspond à "${visualBrand}".`,
        severity: 'HIGH',
      });
    }

    const sellerModelLower = modelGuess.toLowerCase();
    const visualModelLower = visualModel.toLowerCase();
    const isModelConflict = visualModelLower.length > 2 && sellerModelLower.length > 2 && !visualModelLower.includes(sellerModelLower) && !sellerModelLower.includes(visualModelLower);

    if (isModelConflict) {
      detectedContradictions.push({
        field: 'Modèle ou Référence',
        sellerValue: modelGuess,
        visualValue: visualModel,
        explanation: `Le titre soumis mentionne "${modelGuess}", or l'inspection visuelle identifie formellement "${visualBrand} ${visualModel}".`,
        severity: 'HIGH',
      });
    }

    if (detectedColor && visualColor && detectedColor.toLowerCase() !== visualColor.toLowerCase() && detectedColor !== 'Standard' && visualColor !== 'Standard') {
      detectedContradictions.push({
        field: 'Couleur',
        sellerValue: detectedColor,
        visualValue: visualColor,
        explanation: `Le titre mentionne "${detectedColor}", alors que la couleur constatée sur la photo est "${visualColor}".`,
        severity: 'MEDIUM',
      });
    }

    if (proposedOfficialProduct.truthScore < 60 && detectedContradictions.length === 0) {
      detectedContradictions.push({
        field: 'Conformité Fiche / Visuel',
        sellerValue: rawName,
        visualValue: `${visualBrand} ${visualModel}`,
        explanation: proposedOfficialProduct.truthRationale || `Décalage détecté entre les informations déclarées et l'analyse visuelle de l'article.`,
        severity: 'HIGH',
      });
    }

    // 4.d Build Images list & Source High-Definition Official Packshots
    const finalImages: SuggestedOfficialImage[] = [];
    const seenImageUrls = new Set<string>();

    // 1. Seller Images
    for (let idx = 0; idx < assets.length; idx++) {
      const a = assets[idx];
      const preview = this.resolveAssetUrl(a.preview);
      if (preview && !seenImageUrls.has(preview)) {
        seenImageUrls.add(preview);
        finalImages.push({
          id: `seller-img-${a.id || idx}`,
          url: preview,
          previewUrl: preview,
          label: idx === 0 ? `Photo vendeur principale` : `Photo secondaire #${idx + 1}`,
          isPrimary: idx === 0,
          source: 'Photo Vendeur Certifiée',
          imageType: idx === 0 ? 'MAIN_WHITE_BG' : 'BACK',
        });
      }
    }

    // 2. Search Genuine HD Official Packshots via DuckDuckGo / Bing / Wikimedia
    try {
      const searchBrand = visualBrand || proposedOfficialProduct.brand || brandGuess;
      const searchModel = visualModel || proposedOfficialProduct.model || modelGuess;
      if (searchBrand && searchBrand.length >= 2 && searchModel && searchModel.length >= 2) {
        const sourced = await fetchRealProductImages({
          brand: searchBrand,
          model: searchModel,
          colors: detectedColor && detectedColor !== 'Standard' ? [detectedColor] : [],
          maxTotal: 6,
        });

        for (const s of sourced) {
          if (!seenImageUrls.has(s.url) && !seenImageUrls.has(s.previewUrl)) {
            seenImageUrls.add(s.url);
            seenImageUrls.add(s.previewUrl);
            finalImages.push({
              id: s.id,
              url: s.url,
              previewUrl: s.previewUrl,
              label: s.title || `Packshot Officiel ${searchBrand} ${searchModel}`,
              isPrimary: finalImages.length === 0,
              source: `Catalogue Officiel (${s.source})`,
              variantOptionValue: s.variantOptionValue,
              imageType: s.imageType || 'MAIN_WHITE_BG',
            });
          }
        }
      }
    } catch (imgErr: any) {
      console.warn('[ProductApprovalWorkflow] Failed to source external packshots:', imgErr?.message);
    }

    if (finalImages.length > 0) {
      proposedOfficialProduct.suggestedOfficialImages = finalImages;
    }

    // 4.e Duplicate / New-Variant detection (combining LLM visual+semantic match and searchOfficialProducts)
    const searchQueryForDuplicates = `${visualBrand} ${visualModel}`.trim() || rawName;
    const duplicatesResult = await this.toolRegistry.execute(
      'findPotentialDuplicates',
      {
        query: searchQueryForDuplicates.length >= 3 ? searchQueryForDuplicates : rawName,
        brand: visualBrand || brandGuess,
        excludeId: productId,
      },
      context
    ).catch(() => ({ duplicates: [] }));

    const matches: any[] = duplicatesResult?.duplicates || [];
    const allKnownCandidates = [...preCandidates, ...matches];
    const llmMatchedId = proposedOfficialProduct.matchedExistingProductId;
    const llmRelation = proposedOfficialProduct.matchRelationType;
    const llmMatchedObj = llmMatchedId
      ? allKnownCandidates.find((m: any) => String(m.id) === String(llmMatchedId))
      : null;

    const topMatch = llmMatchedObj || (matches.length > 0 ? matches[0] : null);
    const hasLlmMatch = Boolean(llmMatchedId && llmRelation && llmRelation !== 'NONE' && llmMatchedObj);
    const hasTextMatch = aiStatus !== 'OK'
      ? Boolean(topMatch && topMatch.similarityScore >= 0.45)
      : Boolean(llmRelation !== 'NONE' && topMatch && topMatch.similarityScore >= 0.75);
    const isMatched = hasLlmMatch || hasTextMatch;

    const matchType: 'EXACT_VARIANT' | 'NEW_VARIANT' | 'NONE' = !isMatched
      ? 'NONE'
      : (llmRelation === 'NEW_VARIANT' || llmRelation === 'EXACT_VARIANT' ? llmRelation : 'EXACT_VARIANT');

    const duplicateMatch: DuplicateMatchInfo = {
      found: isMatched,
      matchType,
      confidence: hasLlmMatch ? 0.90 : (topMatch ? Math.min(topMatch.similarityScore + 0.1, 0.98) : 0),
      targetProductId: topMatch?.id,
      targetProductName: topMatch?.name,
      targetProductImage: topMatch?.featuredAssetPreview ? this.resolveAssetUrl(topMatch.featuredAssetPreview) : undefined,
      targetProductCollections: topMatch?.collections || [],
      targetProductVariantsCount: topMatch?.variantsCount || 0,
      targetVariantId: proposedOfficialProduct.matchedTargetVariantId,
      suggestedNewVariantOptions: proposedOfficialProduct.suggestedNewVariantOptions,
      similarityScore: topMatch?.similarityScore,
      reason: !isMatched
        ? 'Aucun produit similaire détecté dans le catalogue officiel.'
        : matchType === 'NEW_VARIANT'
          ? `Même produit que #${topMatch.id} "${topMatch.name}" — nouvelle variante proposée.`
          : `Doublon potentiel avec la fiche officielle #${topMatch.id} "${topMatch.name}".`
    };

    // 5. Decision recommendation & confidence
    let recommendation: 'APPROVE_OFFICIAL' | 'REGRAFT_EXISTING' | 'REQUEST_INFORMATION' | 'REJECT';
    let confidence = 0.85;
    let decisionRationale = '';

    if (!proposedOfficialProduct.isValidSubmission || proposedOfficialProduct.rejectionCategory === 'NONSENSE_SPAM') {
      recommendation = 'REJECT';
      confidence = 0.98;
      decisionRationale = `Soumission invalide / spam (${proposedOfficialProduct.truthRationale}).`;
    } else if (duplicateMatch.found && (duplicateMatch.similarityScore || 0) >= 0.65) {
      recommendation = 'REGRAFT_EXISTING';
      confidence = 0.92;
      decisionRationale = `Ce produit existe déjà (#${topMatch.id} ${topMatch.name}). Recommandation : re-greffer l'offre vendeur.`;
    } else if (detectedContradictions.length > 0) {
      recommendation = 'REQUEST_INFORMATION';
      confidence = 0.85;
      decisionRationale = `Contradiction détectée entre le texte vendeur et la photo (${detectedContradictions.map(c => c.field).join(', ')}).`;
    } else if (qualityScore.canPublish && proposedOfficialProduct.truthScore >= 60) {
      recommendation = 'APPROVE_OFFICIAL';
      confidence = Math.min(0.95, Math.max(0.70, proposedOfficialProduct.truthScore / 100));
      decisionRationale = `Le produit est prêt pour le catalogue officiel.`;
    } else {
      recommendation = 'REQUEST_INFORMATION';
      confidence = 0.80;
      decisionRationale = `Données incomplètes à vérifier avant publication.`;
    }

    const resultPayload: ProductApprovalAnalysis = {
      productId,
      aiStatus,
      aiErrorMessage,
      recommendation,
      confidence,
      decisionRationale,
      duplicateMatch,
      sellerVariants,
      proposedOfficialProduct,
      detectedContradictions: detectedContradictions.length > 0 ? detectedContradictions : undefined,
      qualityScore,
      usedDataSources: [
        'Vendure Product Entity #' + productId,
        'Ahizan searchOfficialProducts Index',
        'Ahizan GlobalOptionGroups',
      ]
    };
    if (useCache && aiStatus === 'OK') {
      if (this.analysisCache.size >= 100) {
        const firstKey = this.analysisCache.keys().next().value;
        if (firstKey) this.analysisCache.delete(firstKey);
      }
      this.analysisCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60 * 1000, data: resultPayload });
    }
    return resultPayload;
  }

  /**
   * Régénération granulaire d'un champ de la fiche
   */
  async regenerateField(
    productId: string,
    field: 'title' | 'description' | 'seo' | 'images' | 'specs',
    currentProposal: ProposedOfficialProduct,
    context?: RequestContext
  ): Promise<Partial<ProposedOfficialProduct>> {
    const product = await this.toolRegistry.execute('getProductDetails', { productId }, context).catch(() => null);
    const rawName = product?.name || currentProposal.name;

    try {
      const model = modelGateway.getModel();

      if (field === 'title') {
        const { text } = await generateText({
          model,
          prompt: `Rédige un titre e-commerce complet, professionnel, détaillé et vendeur pour le produit officiel : "${rawName}".
Marque: ${currentProposal.brand}, Modèle: ${currentProposal.model}.
Format attendu : [Type de produit] [Marque] [Modèle / Gamme exacte] [Spécification majeure standard / Processeur / Édition / Caractéristique distinctive globale].
Exemples :
- "Smartphone Samsung Galaxy S8 Écran Infinity 5.8'' Super AMOLED Double SIM"
- "Ordinateur Portable HP 15 Intel Core i5 8Go RAM 512Go SSD Windows 11"
Important : Le titre doit être riche et valorisant sans être réduit à 2 mots, et sans couleur/taille unique.
Retourne uniquement le titre épuré sur une seule ligne.`,
        });
        return { name: text.trim().replace(/^["']|["']$/g, '') || `${currentProposal.brand} ${currentProposal.model}` };
      }

      if (field === 'description') {
        const { text } = await generateText({
          model,
          prompt: `Rédige une description e-commerce longue et complète en HTML pour la fiche officielle de "${currentProposal.name}".
Marque: ${currentProposal.brand}, Modèle: ${currentProposal.model}.
Format attendu : Balises <h3>, <p>, <ul>, <li>, <strong>.
Inclus : Présentation détaillée, points forts et caractéristiques, contenu du coffret, garantie et service client Ahizan Bénin.
Retourne uniquement le code HTML propre sans bloc markdown.`,
        });
        const cleanHtml = text.replace(/```html/g, '').replace(/```/g, '').trim();
        return {
          description: cleanHtml,
          shortDescription: `${currentProposal.name} original certifié par Ahizan Marketplace. Finition soignée, performances optimales et garantie avec livraison rapide au Bénin.`
        };
      }

      if (field === 'seo') {
        return {
          seoTitle: `Acheter ${currentProposal.name} au meilleur prix | Ahizan Bénin`,
          seoDescription: `Commandez votre ${currentProposal.name} authentique en ligne sur Ahizan. Livraison sécurisée à Cotonou, Calavi, Porto-Novo et tout le Bénin.`,
        };
      }

      if (field === 'specs') {
        return {
          technicalSpecs: [
            { key: 'Marque', value: currentProposal.brand, facetKey: 'brand' },
            { key: 'Modèle', value: currentProposal.model, facetKey: 'model' },
            { key: 'Garantie Constructeur', value: '12 Mois Certifié', facetKey: 'warranty' },
            { key: 'Disponibilité', value: 'En Stock Bénin', facetKey: 'availability' },
            { key: 'État', value: 'Neuf d\'Origine', facetKey: 'condition' }
          ]
        };
      }

      if (field === 'images') {
        const baseImages = currentProposal.suggestedOfficialImages || [];
        const seenUrls = new Set(baseImages.map(img => img.url));
        const newImages: SuggestedOfficialImage[] = [...baseImages];

        const searchBrand = currentProposal.brand || '';
        const searchModel = currentProposal.model || '';
        if (searchBrand.length >= 2 || searchModel.length >= 2) {
          const sourced = await fetchRealProductImages({
            brand: searchBrand,
            model: searchModel,
            maxTotal: 8,
          });

          for (const s of sourced) {
            if (!seenUrls.has(s.url) && !seenUrls.has(s.previewUrl)) {
              seenUrls.add(s.url);
              seenUrls.add(s.previewUrl);
              newImages.push({
                id: s.id,
                url: s.url,
                previewUrl: s.previewUrl,
                label: s.title || `Packshot HD ${searchBrand} ${searchModel}`,
                isPrimary: newImages.length === 0,
                source: `Catalogue Officiel (${s.source})`,
                variantOptionValue: s.variantOptionValue,
                imageType: s.imageType || 'MAIN_WHITE_BG',
              });
            }
          }
        }

        return {
          suggestedOfficialImages: newImages,
        };
      }

    } catch (err: any) {
      console.warn('[ProductApprovalWorkflow] regenerateField error, using fallback:', err.message);
    }

    return currentProposal;
  }
}
