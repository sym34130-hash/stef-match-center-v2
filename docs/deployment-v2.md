# Pilote indépendant entièrement gratuit

Budget validé : 0 €. Dépôt public indépendant, runners GitHub Actions standards, Render Free 512 Mo / 0,1 CPU. Aucun disque persistant, base supplémentaire ou abonnement. Aucun service Render n'est créé par ces fichiers.

## Stockage et limites acceptées

Le dossier propre à V2 est `/tmp/stef-match-center-v2/agencies`. Les fichiers peuvent disparaître lors d'une mise en veille, d'un redémarrage ou d'une recréation de l'instance Render. Les utilisateurs acceptent de réimporter leurs sources si nécessaire. Une variable de chemin ne rend pas les données durables.

Le test de volume Docker est seulement un contrôle technique indépendant de lecture/écriture et de reprise. Il ne prescrit aucun disque en production. La recréation sans volume vérifie séparément le comportement vide attendu.

## Isolation et quotas

Utiliser un workspace Hobby distinct de V1, sous réserve d'éligibilité du compte. Render annonce jusqu'à cinq workspaces Hobby et 750 heures gratuites par workspace. Le plan Hobby annonce 5 Go de bande passante par mois. Vérifier également le quota de minutes de construction et les consommations effectives avant toute création. Sans moyen de paiement, les dépassements entraînent une suspension ou le blocage des builds ; avec un moyen de paiement, des suppléments peuvent être facturés. Pour le budget strictement nul, ne pas ajouter de moyen de paiement au nouvel espace et vérifier ses limites de dépenses. Ne pas modifier le workspace ni le service V1, ni réutiliser ses secrets, accès ou données.

Sources : [Free](https://render.com/docs/free), [workspaces](https://render.com/docs/team-members), [tarifs](https://render.com/pricing.md), [facturation Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

GitHub Actions utilise seulement `ubuntu-latest` standard dans ce dépôt public, sans runner payant, cache ni artefact stocké. Les journaux du benchmark contiennent uniquement des opérations fictives et des mesures agrégées. Les comparaisons sur vrais fichiers restent locales et ne font pas partie des sources publiques.

## Certification préalable

Le workflow doit construire réellement Linux/amd64 / Node22, exécuter les tests et publier dans ses journaux les mesures cgroup du conteneur. Le benchmark Free tourne à 512 Mio, sans swap et à 0,1 CPU, sur 140, 5 600, 11 200 et 19 600 opérations fictives qualifiées, puis des imports successifs, recalculs, accès simultanés et PDF. Trois répétitions Free sont demandées ; 1 et 2 Gio sont uniquement des plafonds de diagnostic locaux au runner gratuit. Ils ne constituent pas une proposition d'abonnement.

La mémoire courante cgroup et son pic cumulé sont distincts du RSS. Le pic reste cumulé sur la vie du conteneur, il ne faut pas l'attribuer artificiellement à chaque seule étape. Relever les erreurs HTTP, OOM, redémarrages et latences. Un test froid de conteneur ne reproduit pas tout le délai d'orchestration de Render après veille : celui-ci doit être contrôlé après l'autorisation de déploiement.

## Première mise en ligne, après autorisation seulement

1. Vérifier le SHA validé, les résultats CI/Docker et la viabilité réelle sous Free. Un petit import seul ne suffit pas.
2. Créer uniquement le workspace et service V2 gratuits ; ne pas activer de service, option, runner ou dépassement payant.
3. Appliquer le modèle `render.v2.example.yaml` seulement après accord explicite. Contrôler `plan: free`, aucune section `disk`, auto-déploiement désactivé et `/api/health`.
4. Créer des accès V2 indépendants et injecter `STEF_AGENCIES_JSON` dans les secrets du nouveau service ; aucune valeur réelle dans Git.
5. Vérifier que l'adresse souhaitée est disponible ; elle n'est pas réservée par le code.
6. Démarrer vide, contrôler santé/assets/authentification, puis laisser les utilisateurs importer volontairement. Ne pas recopier le stockage V1.
7. Mesurer les imports représentatifs, recalculs, export, concurrence et réveil réel ; vérifier KPI, cartons, navigation et fonctionnalité.

Si Free ne tient pas les limites sans dégradation, arrêter et documenter le blocage. Aucun passage automatique à une offre payante.

## Retour arrière

Arrêter exclusivement V2, ou revenir à son commit validé précédent si disponible. Conserver les fichiers éventuellement disponibles pour analyse ; ne pas promettre leur survie au redéploiement. Aucun retour arrière ne doit toucher V1. Réimporter uniquement avec les utilisateurs autorisés, après accord, lorsque les données temporaires ont disparu.
