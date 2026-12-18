# STEF Match Center 2 — V2 Pilote

Application indépendante fondée sur le moteur A:H certifié localement au Lot 14E.
La V1 reste une application distincte : aucun basculement, aucune copie de ses données et aucun déploiement vers son dépôt ou son service.

## Exécution

Prérequis : Node.js 22 récent et pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm build
```

Définir explicitement dans l'environnement :

- `STEF_AGENCIES_JSON` : tableau d'agences, chacune avec `code`, `name`, `accessCode` indépendant et `canImport` booléen. Aucun accès de secours n'est fourni. Plusieurs accès distincts écriture/lecture seule sont possibles pour une même agence.
- `STEF_DATA_DIR` : dossier exclusivement réservé à la V2 ; obligatoire en production.
- `PORT` : choisir un port libre pour une recette locale, par exemple 5220.
- `STEF_BIND_HOST=127.0.0.1` pour une recette locale ; laisser le service Docker écouter sur son interface réseau en hébergement.

Puis lancer `pnpm start` avec ces variables exportées. Ne pas écrire de secret dans un fichier suivi par Git.

L'application démarre vide. Les utilisateurs autorisés importent volontairement leurs fichiers. Les tests utilisent des données fictives et des dossiers temporaires ; aucune fixture réelle n'est livrée.

## Contrat de source

La V2 repère les en-têtes en première ligne, de A à H, quel que soit le nom de l’onglet. Elle attend dans cet ordre l’opérateur, la date/heure Excel, le type d’opération, la position, le code voyage, l’agence segment, le type segment et la température saisie. Les anciens formats A:G et H « Filtre opérateur » restent acceptés avec la température indisponible. Les colonnes calculées et les TCD ne pilotent pas les calculs.

Si plusieurs onglets sont compatibles, la V2 utilise celui nommé `Données` s’il est conforme. Sinon, l’import est refusé pour éviter de mélanger deux extractions. Dans ce cas, nommez l’onglet choisi `Données` ou importez une copie ne contenant que l’extraction souhaitée.

Les profils existants, leurs périmètres et exclusions sont conservés. Une nouvelle agence doit confronter ses extractions et son organisation au profil appliqué : le pilote ne constitue pas une certification universelle.

Température : DECHG seulement ; une mesure numérique valide, y compris zéro, protège le groupe. Sinon un carton par opérateur admissible et distinct, voyage et journée. Les cartons de chargement à quai restent indépendants.

## Contrôles

```sh
pnpm lint
pnpm build
pnpm test
pnpm test:yellow
pnpm test:engine
pnpm test:pdf
pnpm test:isolation
pnpm test:persistence
pnpm test:deploy
pnpm test:ui
pnpm test:ui:responsive
pnpm test:privacy
pnpm audit
```

Avec Docker disponible : `docker build --platform linux/amd64 -t stef-match-center-v2:validation .`, puis `pnpm test:docker`.

Les comparaisons sur classeurs réels, leurs assertions et leurs résultats restent dans la recette privée locale. Seuls des jeux entièrement fictifs sont exécutés dans cette CI publique.

[Architecture](docs/architecture-v2.md) · [Publication et retour arrière](docs/deployment-v2.md).
