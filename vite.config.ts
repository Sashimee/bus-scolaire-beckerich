// `vitest/config` plutôt que `vite` : c'est lui qui connaît la clé `test` ci-dessous.
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Les deux fonds de la charte, LUS dans `src/index.css`.
 *
 * La barre système du navigateur et l'écran de démarrage de l'application installée ne
 * peuvent pas lire une variable CSS : il leur faut une couleur en dur, dans une balise
 * `<meta>` et dans le manifeste. Elle y était recopiée à la main, ce qui rendait fausse
 * la promesse de la couche `tokens` — « réaligner la charte en changeant `tokens` et
 * rien d'autre ». On l'extrait donc du jeton, à la construction. R70.
 */
function fondsDeLaCharte(): { sombre: string; clair: string } {
  const css = readFileSync(resolve(import.meta.dirname, 'src/index.css'), 'utf8')
  const fonds = [...css.matchAll(/--fond:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1])
  if (fonds.length < 2) {
    throw new Error(
      "Impossible de lire les jetons --fond dans src/index.css : la barre système et " +
        'le manifeste en dépendent.',
    )
  }
  // Ordre d'écriture dans la feuille : la palette sombre d'abord (le défaut), la claire
  // ensuite. Un troisième bloc répète la claire pour la préférence système.
  return { sombre: fonds[0], clair: fonds[1] }
}

// Le chemin de base n'est jamais codé en dur : GitHub Pages sert le site sous
// /bus-scolaire-beckerich/, mais la commune pourrait un jour l'héberger sous un autre
// préfixe ou sur un domaine propre. Une variable d'environnement suffit alors.
const base = process.env.BASE_PATH ?? '/bus-scolaire-beckerich/'

// Origine publique du site, sans barre finale. Le défaut couvre GitHub Pages ; une
// commune qui hébergerait le site ailleurs pose la variable, comme pour `BASE_PATH`.
const urlPublique = (
  process.env.URL_PUBLIQUE ?? `https://sashimee.github.io${base.replace(/\/$/, '')}`
).replace(/\/$/, '')

// Empreinte du déploiement. Le hook useVersionCheck relit version.json à intervalles
// réguliers et propose le rechargement quand l'empreinte a changé.
const version = process.env.GITHUB_SHA?.slice(0, 7) ?? 'dev'
const dateBuild = new Date().toISOString()

/**
 * Politique de sécurité du contenu, posée en balise `<meta>`.
 *
 * GitHub Pages ne permet pas de définir d'en-tête HTTP : la balise est le seul moyen.
 * Elle est engendrée ici et non écrite en dur dans `index.html`, parce qu'elle doit
 * contenir l'origine du Worker, connue seulement à la construction.
 *
 * Deux directives manquent volontairement. `frame-ancestors` est **ignorée** en balise
 * `<meta>` — la spécification l'exige en en-tête —, l'y écrire donnerait une fausse
 * impression de protection. Et `style-src` autorise `'unsafe-inline'` : Leaflet et le
 * service worker injectent des styles, et une politique qui casse la carte protégerait
 * surtout les parents de leur propre application.
 */
function politiqueSecurite(urlApi: string): string {
  const api = urlApi.replace(/\/$/, '')
  return [
    "default-src 'self'",
    // Plus aucun script tiers : le compteur GoatCounter (`gc.zgo.at`) a été retiré au
    // profit d'une mesure auto-hébergée (lots 27-28), dont le relevé part vers l'API en
    // `connect-src`, couverte par `'self'` (même origine) et par `${api}`.
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://*.tile.openstreetmap.org",
    // `api.github.com` a DISPARU au lot 25 (7b) : `/admin` et sa publication par jeton
    // GitHub personnel sont retirés, toute l'édition passe désormais par l'API (même
    // origine, couverte par `'self'`) sous garde de capacité.
    //
    // `oauth2.googleapis.com` et `www.googleapis.com` : échange du jeton PKCE et
    // écriture dans l'agenda. Ajoutés inconditionnellement — la CSP est statique,
    // alors que l'ID client peut être posé sans reconstruire cette liste.
    `connect-src 'self' https://oauth2.googleapis.com https://www.googleapis.com${api ? ` ${api}` : ''}`,
    // L'écran de consentement Google est une navigation, pas une inclusion : seule
    // `form-action` doit s'ouvrir, et uniquement vers Google.
    "form-action 'self' https://accounts.google.com",
    "font-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    // Aucune raison d'incorporer quoi que ce soit, ni de laisser réécrire les liens
    // relatifs, ni de poster un formulaire ailleurs que chez nous.
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ')
}

/**
 * Métadonnées de partage (Open Graph et Twitter Card).
 *
 * Engendrées ici plutôt qu'écrites dans `index.html` : `og:image` et `og:url` exigent
 * des URL ABSOLUES — les crawlers ne résolvent pas les chemins relatifs —, or l'origine
 * n'est connue qu'à la construction.
 *
 * La description répète l'indépendance du site. Un lien partagé dans un groupe de
 * parents s'affiche avec ce texte et rien d'autre : laisser croire à une communication
 * officielle contredirait le premier principe du projet avant même l'ouverture du site.
 *
 */
function metasPartage(url: string): string {
  const titre = 'Bus scolaire Beckerich'
  const description =
    "Les horaires du bus scolaire de la commune de Beckerich, personnalisés pour chaque enfant. " +
    "Site indépendant, sans lien avec la commune ni avec l'école."

  return [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${titre}" />`,
    `<meta property="og:title" content="${titre}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}/" />`,
    `<meta property="og:image" content="${url}/icones/partage.png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${titre} — site indépendant" />`,
    `<meta property="og:locale" content="fr_LU" />`,
    // `summary_large_image` : la vignette occupe toute la largeur de la carte, ce qui
    // rend la mention d'indépendance lisible au lieu d'une miniature carrée.
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${titre}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${url}/icones/partage.png" />`,
  ]
    .map((m) => `    ${m}`)
    .join('\n')
}

/**
 * Insère la politique et les métadonnées dans `index.html`, au plus près de l'ouverture
 * du `<head>`.
 *
 * **Construction uniquement.** En développement, `@vitejs/plugin-react` injecte un
 * préambule inline pour le rechargement à chaud ; `script-src 'self'` le bloque, et
 * l'application ne démarre plus du tout — page blanche et « can't detect preamble »
 * dans la console. Assouplir la politique pour satisfaire le serveur de développement
 * reviendrait à affaiblir celle qui protège les parents ; on ne la pose donc qu'au
 * build, qui est le seul artefact publié.
 */
function pluginCsp() {
  return {
    name: 'bus-csp',
    apply: 'build' as const,
    transformIndexHtml(html: string) {
      // Même repli que `src/config.ts` : `VITE_URL_WORKER` est le nom que porte
      // encore la variable de dépôt pendant la bascule. Un désaccord entre les deux
      // produirait une CSP qui n'ouvre pas l'origine que l'application appelle —
      // exactement la panne du lot 11, muette et longue à diagnostiquer.
      const csp = politiqueSecurite(process.env.VITE_URL_API || process.env.VITE_URL_WORKER || '')
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n` +
          `${metasPartage(urlPublique)}`,
      )
    },
  };
}

/**
 * Reporte les fonds de la charte dans `index.html`.
 *
 * Sans `apply: 'build'`, contrairement à la CSP : un gabarit qui garderait ses
 * marque-pages en développement afficherait une couleur de barre invalide, et c'est
 * exactement le genre d'écart entre `dev` et le build que la réserve R12 a coûté cher
 * à trouver.
 */
function pluginCharte() {
  return {
    name: 'bus-charte',
    transformIndexHtml(html: string) {
      const fonds = fondsDeLaCharte()
      return html
        .replaceAll('CHARTE_FOND_SOMBRE', fonds.sombre)
        .replaceAll('CHARTE_FOND_CLAIR', fonds.clair)
    },
  }
}

/** Écrit version.json dans le build pour que l'app installée détecte les nouveaux déploiements. */
function pluginVersion() {
  return {
    name: 'bus-version',
    closeBundle() {
      writeFileSync(
        resolve(import.meta.dirname, 'dist/version.json'),
        JSON.stringify({ version, dateBuild }, null, 2),
      )
    },
  }
}

/**
 * Indexation par les moteurs de recherche : `robots.txt`, `sitemap.xml` et, pour les
 * miroirs, la balise `noindex`.
 *
 * Le site a porté `noindex` jusqu'au 2026-09-16, pour ne pas concurrencer la page
 * officielle de la commune. Il s'ouvre depuis aux moteurs — mais UNE seule adresse doit
 * l'être. Le miroir GitHub Pages, servi en repli, pose `HORS_INDEX=1` au build : sans
 * cela, deux copies du même site se disputeraient les résultats, et une balise
 * `canonical` ne saurait pas les départager, le gabarit étant unique pour toutes les
 * routes.
 *
 * Les deux fichiers sont engendrés plutôt que posés dans `public/`, parce que le sitemap
 * et la ligne `Sitemap:` exigent des URL absolues, connues seulement à la construction.
 * Seules les pages d'information entrent au sitemap : les écrans d'un foyer
 * (`/enfant/…`, `/configurer`, `/agenda`, `/reglages`) n'ont rien à montrer sans les
 * données locales du navigateur, et l'espace des agents comme l'API restent hors index.
 */
function pluginIndexation() {
  const horsIndex = process.env.HORS_INDEX === '1'
  const pagesPubliques = ['', 'plan', 'limites', 'independance', 'credits', 'installer']
  const cheminsExclus = ['api/', 'edition', 'connexion', 'comptes', 'reinitialiser', 'commune', 'traductions']
  return {
    name: 'bus-indexation',
    apply: 'build' as const,
    transformIndexHtml(html: string) {
      if (!horsIndex) return html
      return html.replace('<head>', `<head>\n    <meta name="robots" content="noindex" />`)
    },
    closeBundle() {
      const robots = horsIndex
        ? ['User-agent: *', 'Disallow: /', '']
        : [
            'User-agent: *',
            ...cheminsExclus.map((chemin) => `Disallow: ${base}${chemin}`),
            `Sitemap: ${urlPublique}/sitemap.xml`,
            '',
          ]
      const sitemap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...pagesPubliques.map((chemin) => `  <url><loc>${urlPublique}/${chemin}</loc></url>`),
        '</urlset>',
        '',
      ]
      writeFileSync(resolve(import.meta.dirname, 'dist/robots.txt'), robots.join('\n'))
      if (!horsIndex) {
        writeFileSync(resolve(import.meta.dirname, 'dist/sitemap.xml'), sitemap.join('\n'))
      }
    },
  }
}

export default defineConfig({
  base,
  define: {
    __VERSION__: JSON.stringify(version),
    __DATE_BUILD__: JSON.stringify(dateBuild),
  },
  plugins: [
    react(),
    pluginCharte(),
    pluginCsp(),
    pluginIndexation(),
    pluginVersion(),
    VitePWA({
      registerType: 'autoUpdate',
      // Le service worker prend la main immédiatement : un push sur main doit se refléter
      // dans la webapp installée sans que le parent ait à la désinstaller.
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
        // `version.json` sert justement à détecter les nouveaux déploiements : le
        // mettre en cache le rendrait aveugle. Le PDF, lui, pèse 2,2 Mo — l'imposer
        // à l'installation coûterait cher en données mobiles pour un fichier que
        // beaucoup de parents n'ouvriront jamais.
        // `traductions.json` obéit à la même règle que les urgences : précaché, il
        // figerait au déploiement les corrections qu'il sert justement à publier sans
        // reconstruction.
        globIgnores: [
          '**/version.json',
          '**/plan-bus-*.pdf',
          '**/urgences.json',
          '**/traductions.json',
        ],
        /*
         * Ce qui ne doit JAMAIS être remplacé par `index.html`.
         *
         * Un clic sur un lien `download` est une requête de navigation : sans cette
         * liste, la `NavigationRoute` de Workbox l'interceptait et renvoyait la page
         * de l'application. Le parent qui cliquait « Télécharger le plan officiel »
         * récupérait donc un fichier HTML nommé `.pdf`, illisible par tout lecteur.
         */
        navigateFallbackDenylist: [
          /\.pdf$/,
          /\.json$/,
          /^\/[^/]*\/icones\//,
          // Le point d'entrée du Worker n'est pas une page de l'application.
          /\/sw\.js$/,
        ],
        // Ajoute les écouteurs push au service worker généré par Workbox.
        importScripts: ['push-handler.js'],
        runtimeCaching: [
          {
            // Un retard sorti d'un cache serait périmé, donc faux.
            // Depuis le début de l’URL : Workbox ignore sinon une requête d’une autre origine.
            urlPattern: /^https?:\/\/.*\/retards$/,
            handler: 'NetworkOnly',
          },
          {
            // Les urgences doivent toujours être relues en ligne ; le cache ne sert
            // que de filet hors réseau, pour ne pas perdre une annulation déjà connue.
            // Depuis le lot 25, elles viennent de `/api/urgences` (même origine) ; le
            // fichier `urgences.json` reste le repli sans serveur. Les deux sont cachés.
            urlPattern: /(?:urgences\.json|\/api\/urgences)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'urgences',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 1, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
          {
            // Même traitement pour les corrections de traduction : relues en ligne,
            // avec le cache pour seul filet hors réseau.
            urlPattern: /(?:traductions\.json|\/api\/traductions)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'traductions',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 1, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Les tuiles de carte sont le seul appel réseau récurrent de l'app : on
            // les garde au fil de l'eau, mais leur absence ne casse jamais une page.
            urlPattern: /^https:\/\/[abc]\.tile\.openstreetmap\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tuiles-osm',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Le plan officiel est mis en cache dès la première consultation : un
            // parent qui l'a ouvert une fois y a ensuite accès hors ligne.
            urlPattern: /plan-bus-.*\.pdf$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'plan-officiel',
              expiration: { maxEntries: 3, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'Bus scolaire Beckerich',
        short_name: 'Bus scolaire',
        description:
          "Horaires du bus scolaire de la commune de Beckerich, personnalisés par enfant. Site indépendant, sans lien avec la commune.",
        lang: 'fr',
        dir: 'ltr',
        theme_color: fondsDeLaCharte().sombre,
        background_color: fondsDeLaCharte().sombre,
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        categories: ['education', 'travel', 'utilities'],
        /*
         * Ce qu'on atteint par un appui long sur l'icône. Deux raccourcis, pas six :
         * la page d'accueil répond déjà à la question du jour, et n'a rien à faire ici.
         * Restent les deux détours — le plan officiel, qu'on va vérifier quand un doute
         * survient, et la saisie des enfants, qu'on rouvre à chaque changement de rythme.
         */
        shortcuts: [
          { name: 'Horaires officiels', url: `${base}plan` },
          { name: 'Mes enfants', url: `${base}configurer` },
        ],
        icons: [
          { src: 'icones/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icones/icone-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icones/icone-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    // `serveur/` a sa propre configuration, son propre environnement (node, pas
    // jsdom) et ses propres tests, dont certains exigent un PostgreSQL. Les laisser
    // remonter ici rendrait `npm test` dépendant de Docker, et personne ne lancerait
    // plus la boucle courte. `.claude/` porte les copies de travail des agents : leurs
    // tests y remonteraient en double, ceux du serveur sans base et sous jsdom.
    exclude: ['**/node_modules/**', '**/dist/**', 'serveur/**', '.claude/**'],
    // Toutes les règles de date de cette application sont luxembourgeoises : la fin
    // de validité du plan, les vacances, l'heure du prochain bus. Laisser le fuseau
    // à celui de la machine rendait certains tests inertes en intégration continue
    // (qui tourne en UTC) et vivants en local — un test qui ne peut pas échouer là
    // où il compte ne protège rien. R66.
    env: { TZ: 'Europe/Luxembourg' },
  },
})