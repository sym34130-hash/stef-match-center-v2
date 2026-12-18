# Architecture du pilote indépendant

## Chaîne applicative

```text
Données!A:H + profils versionnés + paramètres actifs de ligue
  → server/ah/application.mjs et modules métier spécialisés
  → snapshot natif compatible avec les consommateurs existants
  → server/ah-engine.mjs (contrat applicatif explicite)
  → server/index.mjs (API, permissions, concurrence, stockage)
  → React / graphiques / Coach / Brief / PDF
```

Le serveur n'exécute aucun générateur de code, aucun lanceur de laboratoire et aucun pont expérimental exportant implicitement l'ancien moteur. Les deux fonctions de construction applicative viennent du moteur A:H. Les fonctions de normalisation et de contrat historique réutilisées restent explicites dans `ah-engine.mjs`.

| Élément | Rôle |
|---|---|
| `server/ah/source-engine.mjs` | Lecture de la seule feuille opérationnelle et qualification |
| `server/ah/metrics.mjs`, `operational-engine.mjs`, `numerics.mjs` | Calculs certifiés et précision des seuils |
| `server/ah/players.mjs` | Joueurs et compositions |
| `server/ah/reception.mjs`, `dated-reception.mjs` | Cohorte, séries et périmètre réception |
| `server/ah/yellow-cards.mjs` | Cartons quai et température DECHG, disponibilité et traces |
| `server/ah/application.mjs`, `snapshot-contract.mjs` | Construction du snapshot consommable |
| `config/operational-profiles.json` | Profils et paramètres de qualification existants |
| `server/import-storage.mjs` | Transaction Excel/snapshot et reprise après interruption |
| `server/pilot-config.mjs` | Configuration explicite des accès V2, sans catalogue de secours |
| `server/pdf-106j.mjs` | Parsing 106J conservé ; copie des octets avant PDF.js pour une relecture fiable |

Certains identifiants internes hérités des lots précédents restent stables pour éviter de modifier les contrats. Ils ne constituent pas une dépendance au laboratoire. Les informations factuelles absentes, dont les destinations, ne sont pas inventées.

## Compatibilité et limites

- Les champs de provenance `agency.detectedCode` et `match.legacyDate` sont renseignés au point d'entrée natif pour conserver la confirmation d'agence et les lectures historiques des Causeries/exclusions. Le code détecté reste un indice non fiable issu des segments, distinct de l'espace authentifié.
- Le dictionnaire KPI, les règles de score, ligues, qualification et exclusions sont conservés.
- La sélection de feuilles au chargement évite d'analyser les onglets auxiliaires inutiles ; elle ne change pas les règles métier.
- Les dates/heures doivent être de vraies valeurs Excel. Des dates stockées comme texte ne constituent pas le format A:H certifié.
- Les profils de continuité restent spécifiques au corpus connu. Une extraction d'une nouvelle agence doit être réconciliée avant certification opérationnelle.
- DST : ouvert, accepté et hors périmètre ; aucune nouvelle correction de fuseau n'est introduite.

## Exclusion globale d'un voyage

Les opérations du voyage exclu restent traçables dans la source, avec le motif `travel-exclusion`. Elles sortent des populations actives et des références de qualification, de première réception, de durée DZ et de présence d'un zonage. Les exclusions limitées au chargement ou à la réception gardent leur périmètre propre.

Si le seul ZONAGE d'une position est exclu, sa réception reste soumise à la qualification habituelle. Elle sort de la population des Passes. La Possession conserve la réception dans son dénominateur et ne la compte plus comme zonée. Le Diagnostic peut alors afficher « Zonage absent ». Un autre ZONAGE admissible conserve l'éligibilité selon les définitions de chaque indicateur. Les séries horaires et le score suivent le recalcul. Retirer l'exclusion recalcule à partir du même fichier source.

## Isolation

Le nouveau dépôt est autonome, sans historique Git de V1, import réel, capture confidentielle, sauvegarde personnelle ni secret. Les dépendances locales sont installées indépendamment. Les seuls exemples publiables sont fictifs.

Les API restent relatives à l'origine web. L'URL indépendante sépare les espaces navigateur. La configuration des accès et le dossier de données doivent être propres à la V2. Les files d'opérations, révisions et refus 409 existants sont conservés.

Le Guide garde sa présentation, mais ses instructions de source décrivent A:H. L'ancienne capture contenant des noms réels est remplacée par une illustration entièrement synthétique. Le CSS et les interactions officiels sont conservés ; l'identification « V2 — Pilote » évite la confusion.

## Persistance

Le dossier `STEF_DATA_DIR` contient les fichiers par agence : Excel, snapshot, PDF, Causeries, exclusions, configurations, profils et captures. La persistance réelle dépend du volume monté, pas simplement de la variable d'environnement.

Les imports Excel disposent d'un journal de reprise de la paire Excel/snapshot. Cela ne constitue pas une sauvegarde externe. Une reprise après redémarrage avec le même dossier est testée, ainsi que les révisions, conflits et données manuelles.
