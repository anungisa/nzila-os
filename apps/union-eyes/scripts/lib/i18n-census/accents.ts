/**
 * French typed without its accents ("securite", "l equipe"). It renders without an error and every key exists, so neither the presence of a message nor its
 * arguments says anything about it. Pure: one text at a time, which the caller knows to be French (or asks `isFrench`).
 *
 * WORDS holds words that do not exist without their accents, or that in French text are always the accented one. A word that is also right without them
 * ("demande"/"demandé", "limite"/"limité") is left out: only a person can tell those apart. Add a word when one is found missing its accents.
 */
import ts from 'typescript'

const WORDS = `
  accroît accréditations accéder activité activités adoptée adéquation alignée ambiguïté améliore améliorent améliorer antérieures aperçu appliquées
  après auditabilité autorité autorités axée bibliothèque bientôt bornée cachée cadrée capacité capacités cartographiée catégorie catégories centrée
  chargée chargées chorégraphie clarté classée clé clés cohérence cohérent cohérente cohérentes comité comités communauté communautés complètes composée
  compréhension concrètement concrètes confidentialité conférence conférences congrès connaître continuité contrôle contrôles contrôlée conçu conçue
  conçues conçus coordonnées crédits crée créent créer côtés demandée dernière dernières derrière différentes dirigées dispersés distribuée distribuées
  documentée documentées données début décentralisée décident décider décision décisionnel décisionnelle décisionnels décisions déconnecté décorative
  découvrez décrire décrit défaut défense définit définitions déjà délais délibérations délibérative délibérément délégué déléguée délégués
  démocratiques démontre départ dépend dépendance dépendances déploie déploiement déployable déployables dériver déroulement désormais déstabiliser
  détail détails détecter détenu déterministe développement efficacité entrée espérant examinée explicabilité exécutif exécutifs exécution exécutive
  exécutives façon façonnent fenêtre fenêtres fiabilité fonctionnalité fragilité fragmentées fragmentés français fédérale fédérales fédératif fédératifs fédération
  fédérations gouvernée grâce gère génère génération générationnel gérance hérite héritent héritées héros idée idées immédiat immédiate immédiatement
  implémentation indépendamment indépendance indépendant indépendante instabilité instantanés interprétation interprétations intégral intégration
  intégrer intégrité intégrées intégrés intérêt intérêts inégale jumelée lignée lisibilité légitimité matière matières maturité matériel modèle modèles
  modélisation médiation mémoire mémorabilité mémorable mémorables méthodes méthodologie même neutralité nouveauté numérique numériques numéro nécessite
  négociation optimisée opère opèrent opérateurs opérationnaliser opérationnel opérationnelle opérationnelles opérations orientée parallèles partagée
  pensée pièce pièces plutôt portée possibilité première premières priorité priorités privilégie problème problèmes procédural procédurale procédurales
  procéduraux procédures propriété protège protéger précise précoces précédent précédente précédentes précédents préférence préparation préparer
  présence présent présente présentées préservant préservation préserve préserver préservée préservées présidence présidents prévenir prévoir prévu
  prévue prêt prête prêtes publicité pérennité périmètre qualité quantité relève représentant représentants représentation représentées repérer
  responsabilité responsabilités règlement règlements règles réactive réaliser réalisme réalité réalités récemment récent récente récit récits récupérer
  récurrents réduire réduisent réduit réel réelle réelles réels réessayer référence référentiel région régional régionale régionaux régions réglées
  régulier régulière réinitialiser réouvrent réouvrir répondons réponse réponses répétable répétables répétition répétés résidence résilience résiliente
  résilientes résister résolues résolution résolutions résonance résultat résultats résume résumer réunion réunions révisable révisables réviser
  réviseur révision révéler rôle rôles santé schémas scénario scénarios société solidarité souveraineté spécifique spécifiques stabilité stratégie
  stratégique stratégiques structurée structurées succès supplémentaires synchronisés synthèse synthèses système systèmes sécurité sélectionner
  sélectionnez sélections séquence séquencement série sérieux sûre thème thématique thématiques théâtrale théâtralité théâtre traçabilité traçabilités
  traçable traçables télécharger téléphone téléverser témoignage témoignages tôt unité unités utilisée utilisées validité versionnées visibilité
  vulnérabilité vulnérabilités vérifiable vérifiables vérification vérifications vérifier véritable vérité vétérans écart écarts échangent échelle
  échéances économique économiques écrire écrit écrite éditoriale éditoriales également égalité élaborer élargissez élection élections élevé éligible
  éligibles élu élus élèves éléments émotionnelle énergie énonce éparpillé équipe équipes équitable équité érosion établie était étape étapes état états
  étendre étude études étudier été évaluation évaluations évaluer évalués évitent éviter évolue évolution évolutions événements être œuvre
`

const unaccented = (word: string): string => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/Œ/g, 'Oe')

/** The words as they are typed without their accents. */
const ACCENTED: ReadonlySet<string> = new Set(WORDS.trim().split(/\s+/).map(unaccented))

/** The entry a typed word is missing its accents of, itself or as its plural. */
const entryOf = (typed: string): string | null => {
  const word = typed.toLowerCase()
  return ACCENTED.has(word) ? word : /[^s]s$/.test(word) && ACCENTED.has(word.slice(0, -1)) ? word.slice(0, -1) : null
}

/** An elision typed without its apostrophe: "l equipe", "d approvisionnement", "qu une". */
export const LOST_APOSTROPHE = /(?<![\p{L}\d'’.&])([ldnsjmtc]|qu|jusqu|lorsqu|puisqu) (?=[aeiouyàâéèêëîïôûœ]\p{L}|[aày] |h(?:abit|armon|eure|erit|éri|istoi?r|onor|umain|ypoth))/giu
/** "a" for "à" where the verb cannot stand, and "des" for "dès" where no plural can follow. */
export const LOST_GRAVE = /(?<!\p{L})(?:a travers|a (?:long|court|moyen) terme|aller a|grâce a|quant a|mises? a (?:jour|l|niveau)|jusqu.a|face a (?:l|la|un|une|des)|conforme a|suite a|a (?:jour|partir|venir|soutenir|suivre|traiter|revoir|faire)|des (?:l[ea] (?:départ|début|première)|que|qu.|lors|maintenant|aujourd))(?!\p{L})/giu

/** What a French text is missing: each word, elision or "à" as it was typed. Argument names and markup are not read. */
export function missingAccents(text: string): string[] {
  const shown = text.replace(/\{\s*\w+/g, '{').replace(/<\/?\w+>/g, ' ').replace(/https?:\S+|\/[\w/-]+|\w+(?:,\w+){2,}/g, ' ')
  const words = (shown.match(/\p{L}+/gu) ?? []).filter((word) => entryOf(word) !== null)
  return [...words, ...[...shown.matchAll(LOST_APOSTROPHE), ...shown.matchAll(LOST_GRAVE)].map((match) => match[0].trim())]
}

/** The entries of WORDS that, without their accents, are English words: they say nothing about the language of a text. */
const ALSO_ENGLISH = new Set(`
  strategies categories resume conference conferences integral reactive coherence coherent completes comprehension credits debut decision decisions decorative defense definitions deliberations deliberative depart depend
  detail details disperses election elections elements eligible eligibles entree equitable erosion evaluation evaluations evolution evolutions execution
  executive executives federation federations generation grace immediate implementation integration interpretation interpretations materiel mediation
  memorable memorables operations piece pieces precedent precedents precise preference premiere premieres preparation presence present presents
  preservation preserve preserver presidents procedural procedures protege recent reel reels reference region regional regions repetition representation
  residence resilience resolution resolutions resonance reunion reunions revision role roles scenario scenarios schemas selections sequence sure
  telephone theme tot unite verifiable verification verifications verifier veritable veterans
`.trim().split(/\s+/))
const FRENCH_WORDS = /(?<!\p{L})(?:le|la|les|des|une|un|et|du|pour|avec|dans|est|sont|que|qui|sur|aux|au|par|votre|vos|nos|notre|ce|cette|en|sans|de)(?!\p{L})/giu
const ENGLISH_WORDS = /\b(?:the|and|of|to|with|for|is|are|this|that|your|our|from|by|in|not)\b/i

/** Whether a literal in the source is French: it has an accent, a word that only French has, or two of the language's small words, and none of the English ones. An identifier or an address is not. */
export function isFrench(text: string): boolean {
  if (!/\s/.test(text.trim()) && (/^[a-z]/.test(text) || /[_./:]/.test(text))) return false
  if (ENGLISH_WORDS.test(text) || /\b(?:SELECT|JOIN|WHERE|DECLARE|RAISE)\b/.test(text)) return false
  if (/[éèêàçôûîœù]/i.test(text) || (text.match(FRENCH_WORDS) ?? []).length >= 2 || (/^[LDNSJMTCQ]/.test(text.trim()) && text.trim().search(LOST_APOSTROPHE) === 0 || text.trim().search(LOST_APOSTROPHE) > 0)) return true
  return (text.match(/\p{L}+/gu) ?? []).some((word) => {
    const entry = entryOf(word)
    return entry !== null && !ALSO_ENGLISH.has(entry) && !ALSO_ENGLISH.has(word.toLowerCase())
  })
}

export interface UnaccentedText {
  line: number
  text: string
  missing: string[]
}

const FRENCH_CONDITION = /^\(?(?:fr|isFr|isFR|french|isFrench|locale\.startsWith\(['"]fr['"]\)|\w+ === ['"]fr(?:-CA)?['"])\)?$/

/**
 * Whether the place of a literal says it is French, for a text whose words also exist in English ("Resilience", "Regions"): the `fr` side of a choice, an `fr`
 * or `fr-CA` property, or a value of a list of names of which most are French.
 */
function standsForFrench(node: ts.Node): boolean {
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent
    if (ts.isConditionalExpression(parent) && parent.condition !== current && FRENCH_CONDITION.test(parent.condition.getText())) return parent.whenTrue === current
    if (ts.isPropertyAssignment(parent)) {
      if (parent.name === current) return false
      const name = parent.name.getText().replace(/['"]/g, '')
      if (/^fr(?:-CA)?$/.test(name)) return true
      if (/^en(?:-CA)?$/.test(name)) return false
      if (current === node && ts.isObjectLiteralExpression(parent.parent)) {
        const values = parent.parent.properties.flatMap((property) => (ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer) ? [property.initializer.text] : []))
        if (values.length >= 3 && values.filter(isFrench).length * 2 >= values.length) return true
      }
    }
    if (ts.isFunctionLike(parent)) return false
  }
  return false
}

/** The French literals of a source file that lack accents: strings, template text and JSX text. What an `it`/`pt` property holds is another language. */
export function findUnaccentedFrench(file: string, source: string): UnaccentedText[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: UnaccentedText[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && /^['"]?(?:it|pt)['"]?$/.test(node.name.getText())) return
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const missing = isFrench(node.text) || (/^\p{Lu}|\s/u.test(node.text) && !ENGLISH_WORDS.test(node.text) && standsForFrench(node)) ? missingAccents(node.text) : []
      if (missing.length) found.push({ line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text.replace(/\s+/g, ' ').trim().slice(0, 100), missing })
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}
