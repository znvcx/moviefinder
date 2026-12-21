// Schéma de configuration centralisé et typé de l'instance MovieFinder.
// Source unique de vérité pour : les valeurs par défaut (fallback), la validation serveur,
// la génération dynamique de l'interface d'administration, et la projection publique.
import { config } from '../config.js';
import { cleanText } from '../lib/util.js';

export const CONFIG_DOMAINS = [
  { id: 'appearance', label: 'Apparence & Thème', description: 'Couleurs, ambiance visuelle, taille des affiches et animations.' },
  { id: 'content', label: 'Contenus & Textes', description: 'Nom de l’instance, slogans, messages d’accueil et suggestions rapides.' },
  { id: 'features', label: 'Fonctionnalités', description: 'Activation ou désactivation à chaud des modules de l’application.' },
  { id: 'behavior', label: 'Comportement & Règles', description: 'Quotas, limites de recherche, localisation par défaut et maintenance.' },
  { id: 'integrations', label: 'Intégrations & API', description: 'Liens externes, webhook de notification et état de la clé TMDB.' },
  { id: 'performance', label: 'Performances & Cache', description: 'Durée du cache TMDB, parallélisme et limitations de fréquence.' },
  {
    id: 'mail',
    label: 'E-mail (Mailgun)',
    description: 'Envoi d’e-mails par Mailgun. Désactivé tant que rien n’est configuré : l’application fonctionne très bien sans.',
    guide: {
      title: 'Configurer Mailgun, pas à pas',
      steps: [
        'Ouvre ton compte sur **mailgun.com** (ou crée-le). Note la région choisie à l’inscription, **États-Unis** ou **Europe** : tu en auras besoin plus bas.',
        'Ajoute un **domaine d’envoi** : menu **Sending**, puis **Domains**, puis **Add new domain**. Le plus simple est un sous-domaine du tien, par exemple `mg.exemple.fr`. Mailgun affiche alors des enregistrements DNS (SPF, DKIM) à recopier chez ton hébergeur de nom de domaine ; reviens cliquer sur **Verify DNS settings** jusqu’à ce que le domaine passe à **Active**. Pour un simple essai, le domaine bac à sable `sandboxXXXX.mailgun.org` fonctionne sans DNS, mais n’envoie qu’aux adresses ajoutées dans **Authorized Recipients** (5 au plus, à confirmer par e-mail).',
        'Crée une **clé d’envoi** : dans les réglages de ce domaine, ouvre **Sending API keys**, puis **Add sending key**. Elle ne marche que pour ce domaine, c’est la plus sûre. Copie-la tout de suite, Mailgun ne la réaffiche pas. Si ton menu est différent, cherche « API keys » : une clé privée de compte (**Account**, puis **API security**) convient aussi.',
        'Remplis les champs ci-dessous : région, domaine d’envoi **exactement comme dans Mailgun**, clé, adresse d’expédition (elle doit finir par ce domaine) et **adresse publique** de l’application (celle que tu tapes dans ton navigateur : elle sert aux liens des e-mails). Active l’envoi, puis **enregistre** avec la barre du bas.',
        'Clique sur **Envoyer un e-mail de test** : le message arrive à l’adresse de ton compte administrateur. S’il échoue, le message d’erreur dit ce qui cloche (clé refusée, mauvaise région, domaine inconnu, destinataire non autorisé…).',
      ],
      links: [
        { label: 'Mailgun', url: 'https://www.mailgun.com/' },
        { label: 'Documentation Mailgun', url: 'https://documentation.mailgun.com/' },
      ],
      note: 'La clé est chiffrée en base et n’apparaît jamais en clair, ni dans l’historique, ni dans les exports.',
      action: { label: 'Envoyer un e-mail de test', endpoint: '/admin/mail/test', needsSaved: 'mail.' },
    },
  },
];

const REGIONS = [
  ['FR', 'France'], ['BE', 'Belgique'], ['CH', 'Suisse'], ['LU', 'Luxembourg'], ['MC', 'Monaco'],
  ['CA', 'Canada'], ['US', 'États-Unis'], ['GB', 'Royaume-Uni'], ['IE', 'Irlande'], ['DE', 'Allemagne'],
  ['AT', 'Autriche'], ['ES', 'Espagne'], ['PT', 'Portugal'], ['IT', 'Italie'], ['NL', 'Pays-Bas'],
  ['DK', 'Danemark'], ['SE', 'Suède'], ['NO', 'Norvège'], ['FI', 'Finlande'], ['PL', 'Pologne'],
  ['CZ', 'Tchéquie'], ['BR', 'Brésil'], ['MX', 'Mexique'], ['AR', 'Argentine'], ['JP', 'Japon'],
  ['KR', 'Corée du Sud'], ['IN', 'Inde'], ['AU', 'Australie'], ['NZ', 'Nouvelle-Zélande'],
  ['MA', 'Maroc'], ['TN', 'Tunisie'], ['SN', 'Sénégal'], ['CI', 'Côte d’Ivoire'],
];

const LANGUAGES = [
  ['fr-FR', 'Français'],
  ['fr-CA', 'Français (Canada)'],
  ['en-US', 'Anglais'],
  ['es-ES', 'Espagnol'],
  ['de-DE', 'Allemand'],
  ['it-IT', 'Italien'],
  ['pt-BR', 'Portugais (Brésil)'],
];

export const CONFIG_SCHEMA = [
  // ---------------------------------------------------------------- Apparence & Thème
  {
    key: 'theme.accentColor',
    domain: 'appearance',
    type: 'color',
    label: 'Couleur d’accent principale',
    description: 'Couleur de la lampe utilisée pour les boutons d’action, les liens actifs et les repères visuels.',
    default: '#f6c36a',
    public: true,
  },
  {
    key: 'theme.accentDeepColor',
    domain: 'appearance',
    type: 'color',
    label: 'Couleur d’accent secondaire',
    description: 'Variante plus profonde de la couleur d’accent pour les dégradés et survols.',
    default: '#d9a043',
    public: true,
  },
  {
    key: 'theme.backgroundColor',
    domain: 'appearance',
    type: 'color',
    label: 'Couleur de fond principale',
    description: 'Teinte de la salle de projection (fond général de l’interface).',
    default: '#120e1a',
    public: true,
  },
  {
    key: 'theme.ambientOpacity',
    domain: 'appearance',
    type: 'range',
    label: 'Intensité de la lumière d’ambiance',
    description: 'Opacité du halo coloré flouté derrière les fiches et l’accueil (0 = désactivé).',
    default: 0.34,
    min: 0,
    max: 0.6,
    step: 0.02,
    public: true,
  },
  {
    key: 'theme.posterWidth',
    domain: 'appearance',
    type: 'range',
    label: 'Largeur des affiches',
    description: 'Largeur de référence des jaquettes dans les rangées et les grilles (en pixels).',
    default: 148,
    min: 112,
    max: 216,
    step: 4,
    unit: 'px',
    public: true,
  },
  {
    key: 'theme.reducedMotion',
    domain: 'appearance',
    type: 'boolean',
    label: 'Réduire les animations',
    description: 'Désactive les transitions de vue et les fondus d’ambiance pour une interface plus sobre et rapide.',
    default: false,
    public: true,
  },

  // ---------------------------------------------------------------- Contenus & Textes
  {
    key: 'instanceName',
    domain: 'content',
    type: 'text',
    label: 'Nom de l’instance',
    description: 'Affiché dans l’en-tête, l’onglet du navigateur et le pied de page.',
    default: 'MovieFinder',
    maxLength: 40,
    required: true,
    public: true,
  },
  {
    key: 'content.tagline',
    domain: 'content',
    type: 'text',
    label: 'Accroche du pied de page',
    description: 'Courte phrase affichée sous le nom de l’instance en bas de page.',
    default: 'Décris ce que tu as envie de voir, on le trouve.',
    maxLength: 140,
    public: true,
  },
  {
    key: 'content.homeTitleSuffix',
    domain: 'content',
    type: 'text',
    label: 'Question d’accueil',
    description: 'Texte affiché après le prénom de la personne sur la page d’accueil.',
    default: "qu'est-ce qu'on regarde ce soir ?",
    maxLength: 100,
    public: true,
  },
  {
    key: 'content.searchPlaceholder',
    domain: 'content',
    type: 'textarea',
    label: 'Exemple dans la barre de recherche',
    description: 'Texte indicatif affiché dans le champ principal avant saisie.',
    default: 'Une romance coréenne récente et originale, où deux amis d’enfance se retrouvent des années plus tard…',
    maxLength: 240,
    public: true,
  },
  {
    key: 'content.footerNotice',
    domain: 'content',
    type: 'textarea',
    label: 'Message d’information (pied de page)',
    description: 'Bandeau optionnel affiché en bas de page (ex. contact, règle du serveur, annonce).',
    default: '',
    maxLength: 300,
    public: true,
  },
  {
    key: 'content.moodSuggestions',
    domain: 'content',
    type: 'list',
    label: 'Suggestions d’ambiance rapides',
    description: 'Raccourcis affichés sous la barre de recherche sur l’accueil (laisser vide pour les suggestions par défaut).',
    default: [],
    maxItems: 10,
    itemMaxLength: 60,
    public: true,
  },

  // ---------------------------------------------------------------- Fonctionnalités / Feature Flags
  {
    key: 'registrationMode',
    domain: 'features',
    type: 'select',
    label: 'Inscriptions',
    description: 'S’applique aux nouveaux comptes. Avec « clé IA personnelle », on peut s’inscrire mais pas utiliser les moteurs IA de l’instance. Ce droit se change ensuite pour chaque personne dans « Comptes ».',
    default: config.allowRegistration ? 'open' : 'closed',
    options: [
      ['open', 'Ouvertes'],
      ['own_keys', 'Ouvertes, clé IA personnelle'],
      ['closed', 'Fermées'],
    ],
    public: true,
  },
  {
    key: 'userKeys',
    domain: 'features',
    type: 'boolean',
    label: 'Clés IA personnelles autorisées',
    description: 'Permet à chaque personne de brancher sa propre clé IA, prioritaire et sans quota quotidien. Les comptes sans accès aux clés de l’instance peuvent toujours le faire.',
    default: true,
    public: true,
  },
  {
    key: 'features.enableTonight',
    domain: 'features',
    type: 'boolean',
    label: 'Module « Ce soir »',
    description: 'Affiche l’accès rapide au mode de décision guidé et aux matchs à plusieurs.',
    default: true,
    public: true,
  },
  {
    key: 'features.enableJournal',
    domain: 'features',
    type: 'boolean',
    label: 'Module « Journal »',
    description: 'Affiche le journal des séances visionnées dans la navigation principale.',
    default: true,
    public: true,
  },
  {
    key: 'features.enableAmbientArt',
    domain: 'features',
    type: 'boolean',
    label: 'Arrière-plan ambiant',
    description: 'Charge l’affiche floutée en arrière-plan lors de la navigation et sur les fiches.',
    default: true,
    public: true,
  },
  {
    key: 'features.enableFooterLinks',
    domain: 'features',
    type: 'boolean',
    label: 'Liens communautaires en pied de page',
    description: 'Affiche la colonne « Participer » (code source, bugs, idées) dans le pied de page.',
    default: true,
    public: true,
  },

  // ---------------------------------------------------------------- Comportement & Règles métier
  {
    key: 'dailyQuota',
    domain: 'behavior',
    type: 'range',
    label: 'Recherches IA par jour et par compte',
    description: 'Plafond sur les moteurs de l’instance (0 = illimité). Les administrateurs n’ont pas de limite.',
    default: 25,
    min: 0,
    max: 500,
    step: 1,
    allowInputMax: 10000,
    public: false,
  },
  {
    key: 'monthlyBudget',
    domain: 'behavior',
    type: 'number',
    label: 'Budget IA mensuel ($)',
    description: 'Plafond de dépense estimée pour les moteurs de l’instance (0 = aucun plafond).',
    default: 0,
    min: 0,
    max: 100000,
    step: 0.5,
    unit: '$',
    public: false,
  },
  {
    key: 'defaultRegion',
    domain: 'behavior',
    type: 'select',
    label: 'Pays par défaut',
    description: 'Utilisé pour les plateformes de streaming et la création des nouveaux comptes.',
    default: 'FR',
    options: REGIONS,
    public: true,
  },
  {
    key: 'defaultLanguage',
    domain: 'behavior',
    type: 'select',
    label: 'Langue des fiches par défaut',
    description: 'Langue des titres et résumés TMDB pour les nouveaux comptes.',
    default: 'fr-FR',
    options: LANGUAGES,
    public: true,
  },
  {
    key: 'behavior.defaultMedia',
    domain: 'behavior',
    type: 'select',
    label: 'Filtre média par défaut',
    description: 'Choix pré-sélectionné dans la barre de recherche de l’accueil.',
    default: 'any',
    options: [
      ['any', 'Films et séries'],
      ['movie', 'Films uniquement'],
      ['tv', 'Séries uniquement'],
    ],
    public: true,
  },
  {
    key: 'behavior.minPromptLength',
    domain: 'behavior',
    type: 'range',
    label: 'Longueur minimale d’une demande',
    description: 'Nombre minimal de caractères exigé pour lancer une recherche.',
    default: 2,
    min: 2,
    max: 20,
    step: 1,
    unit: 'car.',
    public: true,
  },
  {
    key: 'behavior.maxPromptLength',
    domain: 'behavior',
    type: 'range',
    label: 'Longueur maximale d’une demande',
    description: 'Nombre maximal de caractères accepté dans le champ de recherche.',
    default: 600,
    min: 150,
    max: 1200,
    step: 50,
    unit: 'car.',
    public: true,
  },
  {
    key: 'behavior.maintenanceMode',
    domain: 'behavior',
    type: 'boolean',
    label: 'Bandeau de maintenance',
    description: 'Affiche un bandeau d’information en haut de l’application (utile avant une mise à jour).',
    default: false,
    public: true,
  },
  {
    key: 'behavior.maintenanceMessage',
    domain: 'behavior',
    type: 'text',
    label: 'Texte du bandeau de maintenance',
    description: 'Message affiché lorsque le bandeau de maintenance est actif.',
    default: 'Une maintenance est en cours. Quelques fonctionnalités peuvent être ralenties.',
    maxLength: 200,
    public: true,
  },

  // ---------------------------------------------------------------- Intégrations & API
  {
    key: 'integrations.repoUrl',
    domain: 'integrations',
    type: 'url',
    label: 'URL du code source',
    description: 'Lien vers le dépôt affiché dans le pied de page.',
    default: 'https://github.com/znvcx/moviefinder',
    maxLength: 300,
    public: true,
  },
  {
    key: 'integrations.supportUrl',
    domain: 'integrations',
    type: 'url',
    label: 'URL de contact / support',
    description: 'Lien externe optionnel affiché dans le pied de page pour contacter l’administration.',
    default: '',
    maxLength: 300,
    public: true,
  },
  {
    key: 'integrations.webhookUrl',
    domain: 'integrations',
    type: 'url',
    label: 'URL de webhook d’administration',
    description: 'Adresse HTTPS optionnelle pour recevoir des notifications système (non exposée côté client).',
    default: '',
    maxLength: 400,
    public: false,
  },
  {
    key: 'integrations.webhookSecret',
    domain: 'integrations',
    type: 'secret',
    label: 'Secret de signature webhook',
    description: 'Jeton chiffré en base, jamais renvoyé en clair ni inclus dans les exports JSON.',
    default: '',
    maxLength: 256,
    public: false,
    secret: true,
  },

  // ---------------------------------------------------------------- E-mail (Mailgun)
  {
    key: 'mail.enabled',
    domain: 'mail',
    type: 'boolean',
    label: 'Envoyer des e-mails',
    description: 'Interrupteur général. Sans lui, aucun e-mail ne part, même si Mailgun est configuré.',
    default: false,
    public: false,
  },
  {
    key: 'mail.mailgunRegion',
    domain: 'mail',
    type: 'select',
    label: 'Région Mailgun',
    description: 'La région de ton compte Mailgun.',
    help: 'Choisie à l’inscription. Si tu hésites : adresse de ton tableau de bord app.mailgun.com (États-Unis) ou app.eu.mailgun.com (Europe). Une mauvaise région donne « domaine introuvable ».',
    default: 'us',
    options: [
      ['us', 'États-Unis (api.mailgun.net)'],
      ['eu', 'Europe (api.eu.mailgun.net)'],
    ],
    public: false,
  },
  {
    key: 'mail.mailgunDomain',
    domain: 'mail',
    type: 'text',
    label: 'Domaine d’envoi',
    description: 'Le domaine déclaré dans Mailgun, sans « https:// » ni « @ ».',
    help: 'Dans Mailgun : Sending, puis Domains. Recopie le nom tel qu’il est écrit, par exemple mg.exemple.fr.',
    placeholder: 'mg.exemple.fr',
    default: '',
    maxLength: 253,
    lowercase: true,
    pattern: '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$',
    patternError: 'Nom de domaine attendu, par exemple mg.exemple.fr (sans https:// ni @).',
    public: false,
  },
  {
    key: 'mail.mailgunApiKey',
    domain: 'mail',
    type: 'secret',
    label: 'Clé API Mailgun',
    description: 'Clé d’envoi du domaine (ou clé privée du compte). Chiffrée en base, jamais renvoyée en clair.',
    help: 'Dans Mailgun : réglages du domaine, puis Sending API keys, puis Add sending key. Colle la clé dès sa création, elle ne sera plus affichée.',
    default: '',
    maxLength: 200,
    public: false,
    secret: true,
  },
  {
    key: 'mail.fromAddress',
    domain: 'mail',
    type: 'text',
    label: 'Adresse d’expédition',
    description: 'L’adresse qui apparaît comme expéditeur. Vide : no-reply@ suivi de ton domaine d’envoi.',
    help: 'Elle doit se terminer par le domaine d’envoi, sinon Mailgun refuse le message.',
    placeholder: 'no-reply@mg.exemple.fr',
    default: '',
    maxLength: 254,
    lowercase: true,
    pattern: '^[^\\s@<>",;]+@[^\\s@<>",;]+\\.[^\\s@<>",;]+$',
    patternError: 'Adresse e-mail attendue, par exemple no-reply@mg.exemple.fr.',
    public: false,
  },
  {
    key: 'mail.fromName',
    domain: 'mail',
    type: 'text',
    label: 'Nom de l’expéditeur',
    description: 'Le nom affiché dans la boîte de réception. Vide : le nom de l’instance.',
    default: '',
    maxLength: 80,
    public: false,
  },
  {
    key: 'mail.publicUrl',
    domain: 'mail',
    type: 'url',
    label: 'Adresse publique de l’application',
    description: 'L’adresse que les membres tapent dans leur navigateur. Elle sert aux liens des e-mails de notification. Vide : aucune notification par e-mail ne part.',
    help: 'Par exemple https://jeux.exemple.fr, avec le sous-dossier éventuel et sans « #/ ». Les membres choisissent ensuite eux-mêmes de recevoir des e-mails dans leurs réglages.',
    default: '',
    maxLength: 300,
    public: false,
  },
  {
    key: 'mail.digestHour',
    domain: 'mail',
    type: 'number',
    label: 'Heure du résumé quotidien',
    description: 'Les membres qui préfèrent un seul e-mail par jour le reçoivent après cette heure (heure du serveur).',
    default: 8,
    min: 0,
    max: 23,
    step: 1,
    unit: 'h',
    public: false,
  },
  {
    key: 'mail.refreshHours',
    domain: 'mail',
    type: 'number',
    label: 'Recherche des nouveautés',
    description: 'Toutes les combien d’heures l’application cherche des nouveautés pour les membres qui reçoivent des e-mails, même quand ils ne sont pas connectés.',
    default: 6,
    min: 1,
    max: 48,
    step: 1,
    unit: 'h',
    public: false,
  },

  // ---------------------------------------------------------------- Performances & Cache
  {
    key: 'performance.tmdbCacheTtl',
    domain: 'performance',
    type: 'range',
    label: 'Durée du cache TMDB',
    description: 'Durée de conservation par défaut des réponses TMDB en base (en secondes).',
    default: 86400,
    min: 300,
    max: 604800,
    step: 300,
    unit: 's',
    public: false,
  },
  {
    key: 'performance.tmdbMaxInflight',
    domain: 'performance',
    type: 'range',
    label: 'Requêtes TMDB simultanées max',
    description: 'Nombre maximal d’appels concurrents vers l’API TMDB pour éviter la saturation.',
    default: 10,
    min: 2,
    max: 20,
    step: 1,
    public: false,
  },
  {
    key: 'performance.searchRateLimit',
    domain: 'performance',
    type: 'range',
    label: 'Limite de recherches / 10 min',
    description: 'Nombre maximal de recherches par compte et par fenêtre de 10 minutes.',
    default: 30,
    min: 5,
    max: 120,
    step: 5,
    public: false,
  },
  {
    key: 'performance.quickSearchDebounce',
    domain: 'performance',
    type: 'range',
    label: 'Délai de la recherche rapide',
    description: 'Temps d’attente avant de lancer la recherche rapide dans l’en-tête (en millisecondes).',
    default: 220,
    min: 100,
    max: 600,
    step: 20,
    unit: 'ms',
    public: true,
  },
];

export const SCHEMA_MAP = new Map(CONFIG_SCHEMA.map((d) => [d.key, d]));
export const LEGACY_KEYS = ['instanceName', 'registrationMode', 'dailyQuota', 'userKeys', 'defaultRegion', 'defaultLanguage', 'monthlyBudget'];
export const REDACTED_MARKER = '__REDACTED__';

/** Ancien réglage « allowRegistration » (oui ou non) : encore présent dans les exports et l'historique d'avant les trois modes. */
export function modernizePatch(patch) {
  if (typeof patch?.allowRegistration !== 'boolean') return patch;
  const { allowRegistration, ...rest } = patch;
  return { registrationMode: allowRegistration ? 'open' : 'closed', ...rest };
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Valide et normalise une valeur selon la définition du schéma.
 * Retourne `{ ok: true, value }` ou `{ ok: false, error }`.
 */
export function validateSettingValue(def, raw) {
  if (!def) return { ok: false, error: 'Paramètre inconnu.' };
  switch (def.type) {
    case 'boolean':
      if (typeof raw !== 'boolean') return { ok: false, error: 'Valeur booléenne attendue.' };
      return { ok: true, value: raw };

    case 'color': {
      const s = String(raw ?? '').trim().toLowerCase();
      if (!COLOR_RE.test(s)) return { ok: false, error: 'Couleur hexadécimale invalide (format #rrggbb).' };
      return { ok: true, value: s };
    }

    case 'number':
    case 'range': {
      const n = Number(raw);
      if (raw === '' || raw === null || raw === undefined || !Number.isFinite(n)) {
        return { ok: false, error: 'Valeur numérique attendue.' };
      }
      const min = def.min ?? -Infinity;
      const max = def.allowInputMax ?? def.max ?? Infinity;
      if (n < min || n > max) {
        return { ok: false, error: `La valeur doit être comprise entre ${min} et ${max}.` };
      }
      const rounded = Number.isInteger(def.step) && def.step >= 1 ? Math.round(n) : Math.round(n * 1000) / 1000;
      return { ok: true, value: rounded };
    }

    case 'text':
    case 'textarea': {
      if (typeof raw !== 'string') return { ok: false, error: 'Texte attendu.' };
      let v = cleanText(raw, def.maxLength ?? 500);
      if (def.lowercase) v = v.toLowerCase();
      if (def.required && !v) return { ok: false, error: 'Ce champ ne peut pas être vide.' };
      if (v && def.pattern && !new RegExp(def.pattern).test(v)) return { ok: false, error: def.patternError || 'Format invalide.' };
      return { ok: true, value: v };
    }

    case 'secret': {
      if (raw === null || raw === undefined) return { ok: true, value: '' };
      if (typeof raw !== 'string') return { ok: false, error: 'Texte attendu.' };
      if (raw === REDACTED_MARKER) return { ok: true, skip: true };
      const v = raw.trim().slice(0, def.maxLength ?? 256);
      return { ok: true, value: v };
    }

    case 'url': {
      if (raw === null || raw === undefined || String(raw).trim() === '') return { ok: true, value: '' };
      if (typeof raw !== 'string') return { ok: false, error: 'URL attendue.' };
      const s = raw.trim().slice(0, def.maxLength ?? 300);
      let u;
      try {
        u = new URL(s);
      } catch {
        return { ok: false, error: 'URL invalide (doit commencer par https:// ou http://).' };
      }
      if (!['http:', 'https:'].includes(u.protocol)) {
        return { ok: false, error: 'Seuls les protocoles http:// et https:// sont autorisés.' };
      }
      return { ok: true, value: u.toString().replace(/\/$/, u.pathname === '/' ? '' : '/') };
    }

    case 'select': {
      const s = String(raw ?? '');
      const valid = (def.options || []).map(([k]) => k);
      if (!valid.includes(s)) return { ok: false, error: 'Option invalide.' };
      return { ok: true, value: s };
    }

    case 'list': {
      if (!Array.isArray(raw)) return { ok: false, error: 'Liste attendue.' };
      const maxItems = def.maxItems ?? 20;
      const itemMax = def.itemMaxLength ?? 80;
      const cleaned = [];
      const seen = new Set();
      for (const item of raw) {
        if (typeof item !== 'string') return { ok: false, error: 'Chaque élément de la liste doit être du texte.' };
        const t = cleanText(item, itemMax);
        if (!t) continue;
        const low = t.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        cleaned.push(t);
        if (cleaned.length >= maxItems) break;
      }
      return { ok: true, value: cleaned };
    }

    default:
      return { ok: false, error: `Type de paramètre non géré : ${def.type}` };
  }
}

/** Renvoie une description du schéma sûre à envoyer au client (aucune valeur secrète). */
export function clientSchema() {
  return {
    domains: CONFIG_DOMAINS,
    fields: CONFIG_SCHEMA.map((d) => ({
      key: d.key,
      domain: d.domain,
      type: d.type,
      label: d.label,
      description: d.description,
      help: d.help || '',
      placeholder: d.placeholder || '',
      pattern: d.pattern || '',
      patternError: d.patternError || '',
      lowercase: !!d.lowercase,
      default: d.secret ? '' : d.default,
      public: !!d.public,
      secret: !!d.secret,
      required: !!d.required,
      min: d.min,
      max: d.max,
      step: d.step,
      allowInputMax: d.allowInputMax,
      maxLength: d.maxLength,
      maxItems: d.maxItems,
      itemMaxLength: d.itemMaxLength,
      unit: d.unit || '',
      options: d.options || null,
    })),
  };
}
