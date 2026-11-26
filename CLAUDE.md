@AGENTS.md

## Environnement

- L'app pointe sur le **Supabase auto-hébergé du VPS** (`EXPO_PUBLIC_SUPABASE_URL` = `epify-supabase.duckdns.org` → 54.37.9.86). Migrations : `ssh ubuntu@54.37.9.86 'docker exec -i supabase_db_Epify psql -U supabase_admin -d postgres' < fichier.sql`, puis `notify pgrst, 'reload schema';`. Redis (`supabase_redis_Epify`) et l'edge runtime tournent aussi sur le VPS.
- `supabase/schema.sql` est un seul fichier où chaque migration est ajoutée **à la fin**. Pour connaître ce qu'une base n'a pas encore reçu : comparer des objets « témoins » (tables, colonnes, fonctions) de chaque version avec la base, puis prendre tout ce qui suit dans le fichier.
- Après un `git pull`, lancer `npm install` : une dépendance déclarée mais pas installée fait échouer le bundle Metro (500 + « MIME type application/json » côté navigateur).

## Conventions UI

- Pas de spinner pour un chargement de page ou de contenu : utiliser les skeletons de `components/Skeleton.tsx` (forme calquée sur le contenu à venir, `tone` pour l'admin). Les spinners restent seulement dans les boutons pendant une action, le pull-to-refresh et le « charger plus ».
- Les lignes de liste (séries, films en mode liste, À voir / À venir) suivent le même modèle de carte : fond `surface`, ombre légère, affiche collée à gauche sur toute la hauteur, texte, coche à droite (voir `components/EpisodeRow.tsx`).

## Vitesse des appels API — déjà en place, à ne pas refaire

- Index sur les requêtes principales, `getCurrentUserId` mutualisé, chargement groupé des films (`getMovieDetailsMany`), page série affichée depuis le cache puis revalidée (`peekShowData`).
- Cache partagé `tvmaze_api_cache` (policies select/insert/update en place) ; lecture groupée par paquets pour la Watch List (`primeTvmazeSharedCache`) ; le casting y passe aussi (`getShowCast`).
- Page film et extras TMDB d'une série en un seul appel `append_to_response` (`primeMovieBundle`, `primeTvBundle` dans `lib/tmdb.ts`) ; la page film utilise le `tmdb_id` enregistré au lieu d'une recherche par titre.
- Policies RLS en `(select auth.uid())` / `(select auth.role())` (évaluées une fois par requête, pas par ligne) — bloc relançable en fin de `supabase/schema.sql` ; toute nouvelle policy doit suivre cette forme.
- Historique de visionnage en un seul appel : `my_watch_history` (séries de jours, bilan, stats via `fetchMyWatchHistory`) et `my_watched_episodes_for_shows` (`fetchWatchedEpisodesForShows`). Ne pas revenir à des boucles `.range()` de 1000 lignes.
- Temps réel et écritures du cache TVmaze mesurés (nov. 2026) : coût négligeable, rien à optimiser.
- `user_movies.poster_path` / `tmdb_id` rattrapés en base (novembre 2026) ; il reste une dizaine de films sans correspondance TMDB.
