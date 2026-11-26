@AGENTS.md

## Environnement

- L'app pointe sur **Supabase Cloud** (`EXPO_PUBLIC_SUPABASE_URL` dans `.env`), pas sur le VPS. Les migrations se lancent dans l'éditeur SQL du dashboard, pas via `docker exec … psql -U supabase_admin` (les commentaires de `supabase/schema.sql` qui parlent de `supabase_admin` visent l'ancienne instance auto-hébergée).
- `supabase/schema.sql` est un seul fichier où chaque migration est ajoutée **à la fin**. Pour connaître ce qu'une base n'a pas encore reçu : comparer des objets « témoins » (tables, colonnes, fonctions) de chaque version avec la base, puis prendre tout ce qui suit dans le fichier.
- Après un `git pull`, lancer `npm install` : une dépendance déclarée mais pas installée fait échouer le bundle Metro (500 + « MIME type application/json » côté navigateur).

## Conventions UI

- Pas de spinner pour un chargement de page ou de contenu : utiliser les skeletons de `components/Skeleton.tsx` (forme calquée sur le contenu à venir, `tone` pour l'admin). Les spinners restent seulement dans les boutons pendant une action, le pull-to-refresh et le « charger plus ».
- Les lignes de liste (séries, films en mode liste, À voir / À venir) suivent le même modèle de carte : fond `surface`, ombre légère, affiche collée à gauche sur toute la hauteur, texte, coche à droite (voir `components/EpisodeRow.tsx`).

## Pistes d'amélioration (vitesse des appels API), par priorité

1. **Policies de `tvmaze_api_cache` absentes en base** — les écritures client (`writeTvmazeSharedCache` dans `lib/tvmaze.ts`) reçoivent un 403, donc le cache partagé des séries ne se remplit pas et chaque utilisateur retape TVmaze (limité à ~20 req / 10 s). Correctif SQL (relançable) : recréer les 3 policies select/insert/update `auth.role() = 'authenticated'` de cette table (voir sa section dans `supabase/schema.sql`). À faire par l'utilisateur dans le dashboard.
2. **Fonction edge `tmdb-cache` dépendante de Redis** — `supabase/functions/_shared/redis.ts` vise l'hôte `redis` du Docker du VPS, inexistant sur Supabase Cloud. Sur Cloud, retirer Redis et ne garder que la table `tmdb_api_cache`. En attendant, le client coupe l'appel après 4 s (`EDGE_FUNCTION_TIMEOUT_MS` dans `lib/tmdb.ts`).
3. **Watch List : une lecture `tvmaze_api_cache` par série** — quand le cache local expire (épisodes : 6 h), `getShow`/`getShowEpisodes` font chacun leur requête PostgREST, soit ~2 × N séries. Faire une lecture groupée `.in("path", …)` par paquets (comme `getMovieDetailsMany` dans `lib/tmdb.ts`), en petits paquets car les listes d'épisodes sont lourdes. Les épisodes vus sont déjà groupés (`primeWatchedEpisodes`).
4. **Page film : 5 appels TMDB séparés** (fiche, casting, vidéos, plateformes, recommandations), chacun pouvant passer par Supabase → edge → TMDB. Utiliser `append_to_response=credits,videos,watch/providers,recommendations` pour un seul appel. Même chose côté séries pour bande-annonce / plateformes / recommandations TMDB.
5. **`getShowCast` jamais en cache partagé** — va toujours directement chez TVmaze. Le faire passer par `getWithSharedCache` comme `getShow`/`getShowEpisodes`.
6. **Films importés de TV Time sans `poster_path` / `tmdb_id`** — chaque `MovieCard` lance une recherche TMDB par titre. Script ponctuel de rattrapage qui renseigne ces colonnes dans `user_movies`.

Déjà en place, à ne pas refaire : index sur les requêtes principales, `getCurrentUserId` mutualisé, chargement groupé des films (`getMovieDetailsMany`), affichage de la page série depuis le cache puis revalidation (`peekShowData`).

## Dette connue

- `supabase/schema.sql` crée `send_report_reply` deux fois avec des types de retour différents (`void` puis `report_replies`) : une installation neuve échoue sur la seconde. Ajouter `drop function if exists public.send_report_reply(uuid, text);` juste avant la seconde définition.
