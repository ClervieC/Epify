// Maintained by hand at each release — write for the person reading it, not
// a dump of commit messages. Newest entry first. Keep app.json/package.json
// "version" AND public/version.json in sync with CHANGELOG[0].version when
// you cut a new release — the last one is what lib/versionCheck.ts polls on
// web to force-reload a stale open tab/PWA onto the new build; forgetting
// it there just means that check silently never fires, not a hard error.
export interface ChangelogEntry {
  version: string;
  date: string; // YYYY-MM-DD
  en: string[];
  fr: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  // Newest entry first — CHANGELOG[0] drives the version shown in Settings
  // (see the file-level comment above for everything else to keep in sync).
  {
    version: "5.3.25",
    date: "2026-12-19",
    en: [
      "Your To Watch and Upcoming movies now open instantly: release dates and posters are kept on your phone, so the list appears right away and only movies it doesn't know yet are fetched. It no longer goes back to loading every time you return to the tab.",
      "A show you've started is no longer stuck in \"Want to watch\": marking an episode watched now moves it to Watching, so it shows up in Watch Next right away instead of loading last. Same when a room marks an episode for you, and shows already started have been fixed.",
    ],
    fr: [
      "Tes films À voir et À venir s'ouvrent maintenant tout de suite : les dates de sortie et les affiches sont gardées sur ton téléphone, donc la liste s'affiche directement et seuls les films qu'il ne connaît pas encore sont récupérés. Elle ne recharge plus à chaque retour sur l'onglet.",
      "Une série commencée ne reste plus bloquée en « À voir » : cocher un épisode la passe maintenant en « En cours », pour qu'elle apparaisse tout de suite dans À regarder ensuite au lieu de charger en dernier. Pareil quand une room coche un épisode pour toi, et les séries déjà commencées ont été corrigées.",
    ],
  },
  {
    version: "5.3.24",
    date: "2026-12-01",
    en: [
      "Rooms have a new look that matches the rest of the app: a big header borrowed from the show you're watching together, To watch / Watched / Members tabs, and the same cards as your shows. The rooms list now shows what each room is watching.",
      "Mark an episode watched together right from the room: each show has its next episode with a check, counted from the last one the room watched together. Movies on the room's list get a check too. A message confirms it was shared with the room.",
      "Add a show or a movie to one of your rooms straight from its page, with the new \"Add to a room\" button (also in the ⋯ menu).",
      "Something wrong with a room? Report it from the room's ⋯ menu, alongside edit, invite and leave.",
      "On a show's page, \"Add to my list\" is now a compact button next to \"Add to a room\", like on a movie's page. Once it's in your list, it turns green so you can tell at a glance — same for a movie already in your watchlist.",
      "A movie's page now has a ⋯ menu like a show's, instead of a lone report flag.",
      "Where to watch shows a single row of platforms: rent and buy were almost always the same stores listed twice.",
      "In Social, several episodes of the same show now open inside their card, one tidy line each.",
    ],
    fr: [
      "Les rooms ont un nouveau look, aligné sur le reste de l'app : un grand en-tête avec l'affiche de la série que vous regardez ensemble, des onglets À voir / Vus / Membres, et les mêmes cartes que tes séries. La liste des rooms montre aussi ce que chaque room regarde en ce moment.",
      "Marque un épisode vu ensemble directement depuis la room : chaque série affiche son prochain épisode avec une coche, à partir du dernier vu ensemble par la room. Les films de la liste de la room ont aussi leur coche. Un message confirme que c'est partagé avec la room.",
      "Ajoute une série ou un film à une de tes rooms directement depuis sa page, avec le nouveau bouton « Ajouter à une room » (aussi dans le menu ⋯).",
      "Un souci avec une room ? Signale-le depuis le menu ⋯ de la room, avec modifier, inviter et quitter.",
      "Sur la page d'une série, « Ajouter à ma liste » est maintenant un bouton compact à côté de « Ajouter à une room », comme sur un film. Une fois dans ta liste, il passe en vert pour le voir d'un coup d'œil — pareil pour un film déjà dans ta liste à voir.",
      "La page d'un film a maintenant un menu ⋯ comme une série, au lieu d'un drapeau de signalement tout seul.",
      "Où regarder affiche une seule ligne de plateformes : location et achat, c'était presque toujours les mêmes boutiques en double.",
      "Dans le Social, plusieurs épisodes d'une même série s'ouvrent maintenant dans leur carte, une ligne propre par épisode.",
    ],
  },
  {
    version: "5.3.23",
    date: "2026-11-26",
    en: [
      "Your streaks, recap and stats load much faster: your whole watch history now comes in one go instead of a thousand episodes at a time — on a big account that was over twenty trips to our servers.",
      "Everything that reads your episodes, shows and movies is faster on our side, the Shows tab included.",
      "Opening a movie is faster: everything on the page (details, cast, trailer, where to watch, recommendations) now comes in a single request instead of five, and movies in your list no longer need to be searched by title first. Same for a show's trailer, platforms and recommendations.",
      "The Shows tab gets your shows' details in a few grouped requests instead of two per show, and a show's cast is now shared between users instead of fetched every time.",
      "Movies imported from another app now have their poster: nearly 2,000 of them were missing one and showed a coloured letter instead.",
    ],
    fr: [
      "Tes séries de jours, ton bilan et tes stats chargent beaucoup plus vite : tout ton historique arrive maintenant d'un coup au lieu de mille épisodes à la fois — sur un gros compte, ça faisait plus de vingt allers-retours avec nos serveurs.",
      "Tout ce qui lit tes épisodes, séries et films est plus rapide de notre côté, onglet Séries compris.",
      "Ouvrir un film est plus rapide : tout ce que montre la page (fiche, casting, bande-annonce, où le regarder, recommandations) arrive en une seule requête au lieu de cinq, et les films de ta liste n'ont plus besoin d'être recherchés par titre avant. Pareil pour la bande-annonce, les plateformes et les recommandations d'une série.",
      "L'onglet Séries récupère les infos de tes séries en quelques requêtes groupées au lieu de deux par série, et le casting d'une série est maintenant partagé entre utilisateurs au lieu d'être rechargé à chaque fois.",
      "Les films importés depuis une autre app ont maintenant leur affiche : près de 2 000 n'en avaient pas et affichaient une lettre de couleur à la place.",
    ],
  },
  {
    version: "5.3.22",
    date: "2026-11-26",
    en: [
      "No more spinners: while a screen loads, you now see a grey outline of what's coming (cards, posters, rows) that fills in as soon as the content arrives, everywhere in the app.",
      "Opening a show is now instant when it's already on your device: what you last saw shows up right away and refreshes quietly behind it, no need to pull to refresh. Coming back to a show from one of its episodes no longer reloads the whole page.",
      "Your To Watch and Upcoming movies load much faster and no longer get stuck: they're fetched in one go from our servers instead of one by one, and a movie that can't be found no longer holds up the others.",
      "The Movies tab now opens on To Watch, what you could watch tonight, instead of your history.",
      "Movies in list view now look like your shows: a card with the poster on the left, the title, the year and when you watched it. To Watch and Upcoming use the same cards.",
      "In a room you didn't create, the report flag now sits on the right of the header instead of floating in the middle.",
    ],
    fr: [
      "Fini les spinners : pendant qu'un écran charge, tu vois maintenant une silhouette grise de ce qui arrive (cartes, affiches, lignes), remplacée par le contenu dès qu'il est là, partout dans l'app.",
      "Ouvrir une série est maintenant instantané quand elle est déjà sur ton appareil : ce que tu avais vu la dernière fois s'affiche tout de suite et se met à jour en douce, plus besoin de rafraîchir. Revenir sur une série depuis un de ses épisodes ne recharge plus toute la page.",
      "Tes films À voir et À venir chargent beaucoup plus vite et ne restent plus bloqués : ils sont récupérés d'un coup depuis nos serveurs au lieu d'un par un, et un film introuvable ne bloque plus les autres.",
      "L'onglet Films s'ouvre maintenant sur À voir, ce que tu pourrais regarder ce soir, au lieu de ton historique.",
      "Les films en mode liste ressemblent maintenant à tes séries : une carte avec l'affiche à gauche, le titre, l'année et la date de visionnage. À voir et À venir utilisent les mêmes cartes.",
      "Dans une room que tu n'as pas créée, le drapeau de signalement est maintenant à droite du header au lieu de flotter au milieu.",
    ],
  },
  {
    version: "5.3.21",
    date: "2026-11-16",
    en: [
      "The tab bar now stays at the bottom of every screen — a show, a movie, a profile, a room, settings — so you can jump to another tab from anywhere. Each tab also remembers where you were: open a show from Explore, switch to Shows, come back to Explore and you're back on that show.",
      "Your watch time now uses each episode's real runtime instead of a flat 42 minutes, on your profile, other people's profiles and your recap. Rewatches count too.",
      "Watching an episode again with a room now counts as a rewatch for anyone who'd already seen it, no question asked. Undoing a room share takes back just that viewing instead of removing the episode from everyone's history.",
      "Movies now show up in Social: see what the people you follow watched, with their rating and feeling, just like episodes.",
      "The platform page is all new: platforms as logos you can tap at the top, a Shows/Movies switch, a genre picker, sorting by popularity, rating or newest, and a \"Not in my list\" filter to find something new. Categories like Coming soon keep their meaning when you filter them, and you get a clear message when nothing matches or the connection drops.",
      "Your watched movies can now be shown as a list, one movie per line, instead of a grid — switch with the buttons next to the count.",
      "A show you add to your list now appears right away on your profile and in your Shows tab, instead of after a while.",
      "Rooms can be reported, with the flag at the top of the room.",
      "In a room, what you've already watched together no longer stays in \"To watch together\".",
      "The username you choose when signing up is now saved with the account, even if you confirm your email on another device — before, those accounts ended up with no username and missing from search. Accounts already in that case are asked to pick one when they open the app.",
    ],
    fr: [
      "La barre d'onglets reste maintenant en bas de chaque écran — une série, un film, un profil, une room, les réglages — pour passer à un autre onglet de n'importe où. Chaque onglet se souvient aussi d'où tu étais : ouvre une série depuis Explorer, passe sur Séries, reviens sur Explorer et tu retrouves la série.",
      "Ton temps de visionnage utilise maintenant la vraie durée de chaque épisode au lieu de 42 minutes pour tous, sur ton profil, celui des autres et ton bilan. Les revisionnages comptent aussi.",
      "Revoir un épisode avec une room compte maintenant comme un revisionnage pour ceux qui l'avaient déjà vu, sans question. Annuler un partage dans une room retire juste ce visionnage au lieu de supprimer l'épisode de l'historique de tout le monde.",
      "Les films apparaissent maintenant dans Social : vois ce qu'ont regardé les gens que tu suis, avec leur note et leur ressenti, comme pour les épisodes.",
      "La page d'une plateforme a été refaite : les plateformes en logos à toucher en haut, un choix Séries/Films, un sélecteur de genre, un tri par popularité, note ou plus récent, et un filtre \"Hors de ma liste\" pour découvrir du nouveau. Les catégories comme Prochainement gardent leur sens quand tu les filtres, et un message clair s'affiche quand rien ne correspond ou que la connexion coupe.",
      "Tes films vus peuvent maintenant s'afficher en liste, un film par ligne, au lieu d'une grille — bascule avec les boutons à côté du compteur.",
      "Une série ajoutée à ta liste apparaît maintenant tout de suite sur ton profil et dans l'onglet Séries, au lieu d'après un moment.",
      "Les rooms peuvent être signalées, avec le drapeau en haut de la room.",
      "Dans une room, ce que vous avez déjà regardé ensemble ne reste plus dans \"À regarder ensemble\".",
      "Le pseudo choisi à l'inscription est maintenant enregistré avec le compte, même si tu confirmes ton email sur un autre appareil — avant, ces comptes se retrouvaient sans pseudo et introuvables dans la recherche. Les comptes déjà dans ce cas doivent en choisir un à l'ouverture de l'app.",
    ],
  },
  {
    version: "5.3.20",
    date: "2026-11-09",
    en: [
      "Your devices now stay in sync in real time: mark an episode watched on your computer and it shows up on your phone within a second, no restart needed. Coming back to the app after a while also checks for anything you did elsewhere in the meantime.",
      "Explore now opens with the streaming platforms: tap Netflix, Disney+ or any other to see everything on it, no search needed.",
      "Rooms have a whole new look: posters instead of long lists, a quick count of what's queued and watched, two big buttons to add something, and members shown as avatars. Tapping something you watched together shows its episodes.",
      "Searching inside a room no longer makes you choose between show and movie first: one search finds both.",
      "Anything from a room is now outlined in the room's color with its name, in your Watch List, Upcoming, the calendar and your movies To Watch, so you know to wait for the others.",
      "Rooms update live: what the others add, watch together or remove shows up right away, no need to reopen the room.",
      "New notification when someone in a room watches a room show without the others and gets 2 or more episodes ahead of you.",
      "Your movies now sync between devices in real time too, and removing a show from your list shows up on your other devices.",
      "Streaming platforms now follow the country you're in, not the app's language: in France with the app in English, you see the French catalog.",
      "Opening a show from a platform or a category is faster.",
      "The stats page loads much faster, even with hundreds of shows: charts and totals show up right away, and genres and remaining episodes follow a second later instead of minutes.",
      "In a room, only the person who added something (or the room's owner) can remove it from the list.",
    ],
    fr: [
      "Tes appareils se synchronisent maintenant en temps réel : marque un épisode comme vu sur ton ordi et il apparaît sur ton téléphone en une seconde, sans redémarrer l'app. En revenant sur l'app après un moment, elle vérifie aussi tout ce que tu as fait ailleurs entre-temps.",
      "Explorer commence maintenant par les plateformes de streaming : touche Netflix, Disney+ ou une autre pour voir tout ce qu'il y a dessus, sans faire de recherche.",
      "Les rooms ont un tout nouveau look : des affiches au lieu de longues listes, un compteur de ce qui est à voir et déjà vu, deux gros boutons pour ajouter, et les membres en avatars. Toucher quelque chose vu ensemble affiche ses épisodes.",
      "La recherche dans une room ne t'oblige plus à choisir entre série et film : une seule recherche trouve les deux.",
      "Tout ce qui vient d'une room est maintenant entouré de la couleur de la room avec son nom, dans ta Watch List, À venir, le calendrier et tes films À voir, pour que tu saches qu'il faut attendre les autres.",
      "Les rooms se mettent à jour en direct : ce que les autres ajoutent, regardent ensemble ou retirent apparaît tout de suite, sans rouvrir la room.",
      "Nouvelle notification quand quelqu'un d'une room regarde une série de la room sans les autres et prend 2 épisodes d'avance ou plus sur toi.",
      "Tes films se synchronisent aussi en temps réel entre tes appareils, et retirer une série de ta liste se voit sur tes autres appareils.",
      "Les plateformes de streaming suivent maintenant le pays où tu es, pas la langue de l'app : en France avec l'app en anglais, tu vois le catalogue français.",
      "Ouvrir une série depuis une plateforme ou une catégorie est plus rapide.",
      "La page de stats charge beaucoup plus vite, même avec des centaines de séries : les graphiques et les totaux s'affichent tout de suite, les genres et les épisodes restants arrivent une seconde après au lieu de plusieurs minutes.",
      "Dans une room, seule la personne qui a ajouté quelque chose (ou le créateur de la room) peut le retirer de la liste.",
    ],
  },
  {
    version: "5.3.19",
    date: "2026-11-07",
    en: [
      "Sharing a show or an episode is all new: copy its link, send it through Messages, WhatsApp and the rest, or send it straight to people you follow (with a message if you like). They get a notification that opens it.",
      "Shows now have their own Share button at the top of their page.",
      "Opening a shared link while logged out now takes you to that show or episode once you've logged in, instead of the home screen.",
      "A room's \"Currently watching\" now fills itself in: it shows every show the room is watching together, not just the one picked in the room's settings, and a show drops out once everyone has finished it. Several at once sit side by side in a row you can swipe.",
    ],
    fr: [
      "Le partage d'une série ou d'un épisode a été entièrement refait : copie son lien, envoie-le par Messages, WhatsApp et les autres, ou envoie-le directement aux gens que tu suis (avec un message si tu veux). Ils reçoivent une notification qui l'ouvre.",
      "Les séries ont maintenant leur propre bouton Partager en haut de leur page.",
      "Ouvrir un lien partagé sans être connecté t'amène maintenant sur la série ou l'épisode une fois connecté, au lieu de l'accueil.",
      "Le \"En cours de visionnage\" d'une room se remplit maintenant tout seul : il affiche toutes les séries que vous regardez ensemble, pas seulement celle choisie dans les réglages de la room, et une série disparaît dès que tout le monde l'a finie. Quand il y en a plusieurs, elles sont côte à côte dans une rangée qu'on fait défiler.",
    ],
  },
  {
    version: "5.3.18",
    date: "2026-11-01",
    en: [
      "Marking an episode watched now pre-selects any room that has that show on one of its lists, with the \"watch with\" picker already open — just uncheck it if you watched alone this time.",
      "Pull down from the top of any screen to reload the app.",
      "Your history is back: tap \"Show earlier episodes\" at the top of My list. It now includes shows you've finished, paused or dropped, which used to be left out (so for many of you it never loaded anything).",
      "Rewatching a show but don't want to go further? A card on the show's page now tells you a rewatch is in progress and which episode is next — tap \"Stop\" on it and the rest stops coming back in Watch Next. Rewatching the first episode again later starts a new rewatch.",
      "See how long things take: each episode's runtime, each season's and the whole show's total, and in your stats, how long it'd take to watch every episode you have left.",
    ],
    fr: [
      "Quand tu marques un épisode comme vu, les rooms qui ont cette série dans une de leurs listes sont maintenant présélectionnées, avec le choix \"regarder avec\" déjà ouvert — décoche si tu l'as regardé seul cette fois.",
      "Tire vers le bas depuis le haut de n'importe quel écran pour recharger l'app.",
      "Ton historique est de retour : touche \"Voir l'historique\" en haut de Ma liste. Il inclut maintenant les séries terminées, en pause ou abandonnées, qui en étaient exclues (pour beaucoup d'entre vous, il ne chargeait donc rien).",
      "Tu revois une série mais tu ne veux pas aller plus loin ? Une carte sur la page de la série indique maintenant que tu es en plein revisionnage et quel épisode est le prochain — touche \"Arrêter\" dessus et la suite ne revient plus dans Watch Next. Revoir le premier épisode plus tard relance un nouveau revisionnage.",
      "Vois combien de temps ça prend : la durée de chaque épisode, le total de chaque saison et de la série, et dans tes stats, le temps qu'il te faudrait pour voir tous les épisodes qui te restent.",
    ],
  },
  {
    version: "5.3.17",
    date: "2026-10-28",
    en: [
      "On a computer, the episode list on the right of an episode page now shows how many times you've watched each episode and which of the people you follow have seen it — just like a show's own page. You can also mark episodes watched (or rewatched) straight from that list. Thanks for the report!",
      "Fixed the Social feed sometimes showing someone's episodes two or three times over when scrolling down — it looked like they'd rewatched a whole season, but it was just the same activity loaded twice.",
    ],
    fr: [
      "Sur ordinateur, la liste des épisodes à droite de la page d'un épisode affiche maintenant combien de fois tu as vu chaque épisode et lesquelles des personnes que tu suis l'ont vu — comme sur la page d'une série. Tu peux aussi marquer un épisode vu (ou revu) directement depuis cette liste. Merci pour le signalement !",
      "Correction du fil Social qui affichait parfois les épisodes de quelqu'un en double ou en triple en faisant défiler — on aurait dit qu'il avait revu toute une saison, mais c'était juste la même activité chargée deux fois.",
    ],
  },
  {
    version: "5.3.16",
    date: "2026-10-23",
    en: [
      "Behind the scenes: genres, streaming-platform lists, and actor pages now also feed the app-wide shared cache, so the first person who looks something up saves everyone else the same TMDB request — these three had quietly been skipping it.",
    ],
    fr: [
      "En coulisses : les genres, les listes de plateformes de streaming et les pages d'acteurs alimentent maintenant aussi le cache partagé de l'app, donc la première personne qui cherche quelque chose évite à tout le monde la même requête TMDB — ces trois-là passaient à côté sans qu'on s'en rende compte.",
    ],
  },
  {
    version: "5.3.15",
    date: "2026-10-23",
    en: [
      "Tap an actor's photo in a show or movie's cast list to see everything else they've been in — movies and TV shows both.",
    ],
    fr: [
      "Touche la photo d'un acteur dans le casting d'une série ou d'un film pour voir tout ce qu'il a fait d'autre — films et séries confondus.",
    ],
  },
  {
    version: "5.3.14",
    date: "2026-10-23",
    en: [
      "\"Contact us\" is now ticket-based too, like reports: every message you send is its own tracked ticket (with its own reply thread) instead of all piling into one never-ending conversation. Send a new message any time — it starts a fresh ticket.",
    ],
    fr: [
      "\"Nous contacter\" fonctionne maintenant aussi par tickets, comme les signalements : chaque message envoyé est son propre ticket suivi (avec son propre fil de réponses) au lieu de s'empiler dans une seule conversation sans fin. Envoie un nouveau message à tout moment — ça démarre un ticket tout neuf.",
    ],
  },
  {
    version: "5.3.13",
    date: "2026-10-23",
    en: [
      "Reports are now a real back-and-forth: reply to a moderator's answer on your report instead of it being a dead end, and replying to a resolved report reopens it. The admin side got the same upgrade, plus a cleaner list of tickets instead of one giant always-open page.",
    ],
    fr: [
      "Les signalements sont maintenant une vraie conversation : tu peux répondre à la réponse d'un modérateur au lieu que ça s'arrête là, et répondre à un signalement résolu le rouvre. Côté modération, même amélioration, avec une liste de tickets plus claire au lieu d'une seule page tout-en-un.",
    ],
  },
  {
    version: "5.3.12",
    date: "2026-10-23",
    en: [
      "Browse screens got a \"platform\" filter — narrow Popular/Top Rated/genre lists down to what's on Netflix, Prime Video, Disney+, and more.",
      "In a room, someone who's pulled at least 2 episodes ahead of you on the linked show now gets a small \"ahead\" badge next to their name.",
    ],
    fr: [
      "Les écrans de parcours ont un nouveau filtre \"plateforme\" — réduis les listes Populaire/Les mieux notés/genre à ce qui est disponible sur Netflix, Prime Video, Disney+, et plus.",
      "Dans une room, quelqu'un qui a au moins 2 épisodes d'avance sur toi sur la série liée affiche maintenant un petit badge \"d'avance\" à côté de son nom.",
    ],
  },
  {
    version: "5.3.11",
    date: "2026-10-21",
    en: ["Rooms load a bit faster now — a few network requests that didn't actually depend on each other were running one after another instead of at the same time."],
    fr: ["Les rooms se chargent un peu plus vite maintenant — plusieurs requêtes réseau qui n'avaient pas besoin de s'attendre les unes les autres se faisaient à la suite au lieu d'être lancées en même temps."],
  },
  {
    version: "5.3.10",
    date: "2026-10-21",
    en: [
      "Profile photo: tap it to choose a new one, reposition it, or remove it. A new photo now opens a move-and-zoom step first, so your face ends up inside the circle instead of wherever the middle of the picture happened to be.",
      "In a room, tap a show under \"Watched together\" to see exactly which episodes you watched together — and undo a single episode from there if it was marked by mistake.",
      "Sharing an episode to a room that someone already watched now asks them to confirm they really rewatched it before it counts again.",
      "Tapping a reply to one of your reports now opens the full conversation.",
      "Fixed a browser autofill popup covering the search results when adding something to a room.",
    ],
    fr: [
      "Photo de profil : touche-la pour en choisir une nouvelle, la recadrer ou la supprimer. Une nouvelle photo passe d'abord par une étape pour la déplacer et zoomer, pour que ton visage tombe bien dans le cercle.",
      "Dans une room, touche une série sous \"Vu ensemble\" pour voir exactement quels épisodes vous avez regardés ensemble — et annuler un seul épisode depuis là s'il a été marqué par erreur.",
      "Partager dans une room un épisode que quelqu'un a déjà vu lui demande maintenant de confirmer qu'il l'a vraiment revu avant que ça compte à nouveau.",
      "Toucher une réponse à un de tes signalements ouvre maintenant toute la conversation.",
      "Corrigé une suggestion de remplissage automatique du navigateur qui cachait les résultats de recherche quand on ajoute quelque chose à une room.",
    ],
  },
  {
    version: "5.3.9",
    date: "2026-10-21",
    en: [
      "Adding a show or movie to a room's \"want to watch together\" list now also adds it to every member's own personal watchlist — if it's already on someone's list in any status (including already watched), it's left untouched.",
    ],
    fr: [
      "Ajouter une série ou un film à la liste \"à regarder ensemble\" d'une room l'ajoute maintenant aussi à la liste personnelle de chaque membre — si c'est déjà dans la liste de quelqu'un, peu importe le statut (même déjà vu), rien n'est modifié.",
    ],
  },
  {
    version: "5.3.8",
    date: "2026-10-21",
    en: [
      "Actually fixed photo uploads (reports, avatar) this time — the real cause was a missing server-side permission on file storage, not the app itself, confirmed by capturing the real failure live.",
      "A room invite notification now clears itself automatically once it's accepted or declined, no matter which screen you did it from.",
    ],
    fr: [
      "Vraiment corrigé l'ajout de photos (signalements, avatar) cette fois — la vraie cause était une permission serveur manquante sur le stockage de fichiers, pas l'app elle-même, confirmé en capturant l'échec réel en direct.",
      "Une notification d'invitation à une room disparaît maintenant automatiquement une fois acceptée ou refusée, peu importe l'écran utilisé.",
    ],
  },
  {
    version: "5.3.7",
    date: "2026-10-21",
    en: [
      "Rooms can now queue up shows and movies they want to watch together before anyone's actually started — a new \"Want to watch together\" list, separate from what's already been watched.",
    ],
    fr: [
      "Les rooms peuvent maintenant mettre en attente des séries et films qu'elles veulent regarder ensemble avant même d'avoir commencé — une nouvelle liste \"À regarder ensemble\", séparée de ce qui a déjà été vu.",
    ],
  },
  {
    version: "5.3.6",
    date: "2026-10-21",
    en: [
      "Redesigned Rooms — cards instead of flat rows in the list, a colored header on the room page, overlapping member avatars instead of a bare count, and progress bars for \"currently watching.\"",
    ],
    fr: [
      "Refonte visuelle des rooms — des cartes au lieu de lignes plates dans la liste, un en-tête coloré sur la page d'une room, des avatars de membres superposés au lieu d'un simple nombre, et des barres de progression pour \"en cours de visionnage.\"",
    ],
  },
  {
    version: "5.3.5",
    date: "2026-10-21",
    en: [
      "Fixed photos still not attaching to a report on Safari — the file picker was hidden with display:none, which Safari doesn't reliably open even with a real click.",
      "Fixed an accepted room invite still showing as pending in the Rooms list.",
      "Report-reply notifications now show which report they're about, not just the reply on its own.",
    ],
    fr: [
      "Correction d'un bug empêchant toujours d'ajouter une photo à un signalement sur Safari — le sélecteur de fichier était caché avec display:none, que Safari n'ouvre pas de façon fiable même avec un vrai clic.",
      "Correction d'une invitation à une room acceptée qui continuait à s'afficher comme en attente dans la liste des rooms.",
      "Les notifications de réponse à un signalement précisent maintenant de quel signalement il s'agit, pas seulement la réponse seule.",
    ],
  },
  {
    version: "5.3.4",
    date: "2026-10-21",
    en: [
      "Explore now shows whether a show is already in your list much faster — the TMDB-to-internal mapping for the popular/trending shows everyone sees is now cached and read in one request, instead of being looked up one show at a time. \"View more\" and search still look things up live as before.",
    ],
    fr: [
      "Explore affiche maintenant beaucoup plus vite si une série est déjà dans ta liste — la correspondance TMDB/interne des séries populaires/tendances que tout le monde voit est désormais mise en cache et lue en une seule requête, au lieu d'être recherchée série par série. \"Voir plus\" et la recherche continuent de chercher en direct comme avant.",
    ],
  },
  {
    version: "5.3.3",
    date: "2026-10-21",
    en: [
      "The diagnostics confirmed our layout was never actually wrong — the extra space below the bottom tab bar right after opening the app from the Home Screen icon comes from iOS itself briefly reporting a taller screen height than it settles on moments later. Added a best-effort nudge on launch to make it settle immediately instead of waiting.",
    ],
    fr: [
      "Le diagnostic a confirmé que notre mise en page n'a jamais été fausse — l'espace en trop sous la barre d'onglets juste après l'ouverture depuis l'icône de l'écran d'accueil vient d'iOS lui-même, qui annonce brièvement une hauteur d'écran plus grande que celle sur laquelle il se stabilise peu après. Ajout d'un correctif au lancement pour forcer cette stabilisation immédiatement plutôt que d'attendre.",
    ],
  },
  {
    version: "5.3.2",
    date: "2026-10-21",
    en: ["Debug build — moved the temporary diagnostic overlay (5.3.1 placed it incorrectly, cut off at the bottom of the screen)."],
    fr: ["Build de debug — déplacement de l'overlay de diagnostic temporaire (la 5.3.1 le plaçait mal, coupé en bas de l'écran)."],
  },
  {
    version: "5.3.1",
    date: "2026-10-21",
    en: ["Debug build — temporary diagnostics to find a remaining bottom-spacing issue on iPhone."],
    fr: ["Build de debug — diagnostic temporaire pour trouver un problème d'espace restant en bas sur iPhone."],
  },
  {
    version: "5.3.0",
    date: "2026-10-21",
    en: [
      "You can now change your username from Settings.",
      "Added a way to report a problem that isn't about a specific show, movie, comment, or user — from Settings.",
      "Admins can now reply directly to a report, so the person who filed it hears back when it's fixed or can't be fixed.",
      "Fixed photos not attaching when filing a report, or when changing your avatar, on iPhone (including from the Home Screen bookmark) and some desktop browsers — the file picker was opening in a way Safari silently ignored.",
      "You can now drag and drop images into a report instead of only using the file picker.",
      "A room invite can now be accepted or declined right from the Rooms list, not only from Notifications.",
      "Sharing an episode or movie with a room now shows a confirmation, instead of looking like nothing happened — which could previously lead to sharing the same thing more than once.",
      "Fixed a search box showing your saved passwords as autofill suggestions on Mac.",
    ],
    fr: [
      "Tu peux maintenant changer de pseudo depuis les Réglages.",
      "Ajout d'un moyen de signaler un problème qui ne concerne ni une série, ni un film, ni un commentaire, ni un utilisateur précis — depuis les Réglages.",
      "Les modérateurs peuvent maintenant répondre directement à un signalement, pour que la personne sache qu'il a été corrigé ou qu'il ne peut pas l'être.",
      "Correction d'un bug empêchant d'ajouter une photo à un signalement, ou de changer sa photo de profil, sur iPhone (y compris depuis le raccourci à l'écran d'accueil) et certains navigateurs d'ordinateur — le sélecteur de fichier s'ouvrait d'une façon que Safari ignorait silencieusement.",
      "Tu peux maintenant glisser-déposer des images dans un signalement, en plus du sélecteur de fichier.",
      "Une invitation à une room peut maintenant être acceptée ou refusée directement depuis la liste des rooms, pas seulement depuis les notifications.",
      "Partager un épisode ou un film avec une room affiche maintenant une confirmation, au lieu de ne rien montrer — ce qui pouvait auparavant mener à partager la même chose plusieurs fois.",
      "Correction d'une barre de recherche qui proposait tes mots de passe enregistrés en autofill sur Mac.",
    ],
  },
  {
    version: "5.2.4",
    date: "2026-10-20",
    en: [
      "Fixed title/content sitting behind the status bar on nearly every screen on an iPhone opened from its Home Screen bookmark — most noticeable on Profile, where the username and email overlapped the time/battery icons.",
    ],
    fr: [
      "Correction du titre/contenu qui s'affichait derrière la barre de statut sur presque tous les écrans, sur un iPhone ouvert depuis son raccourci à l'écran d'accueil — le plus visible sur le Profil, où le pseudo et l'e-mail chevauchaient l'heure/la batterie.",
    ],
  },
  {
    version: "5.2.3",
    date: "2026-10-20",
    en: [
      "Fixed the bottom tab bar having too much empty space below its labels on an iPhone opened from its Home Screen bookmark — it was padded for both its own spacing and the home-indicator clearance stacked together, instead of just the larger of the two.",
    ],
    fr: [
      "Correction d'un espace vide trop important sous les onglets du bas sur un iPhone ouvert depuis son raccourci à l'écran d'accueil — l'espacement propre à la barre et la marge de la home indicator s'additionnaient au lieu de ne garder que la plus grande des deux.",
    ],
  },
  {
    version: "5.2.2",
    date: "2026-10-20",
    en: [
      "History on the Shows tab no longer loads itself the moment the screen finishes loading — it now only appears once you actually pull up past the top of the list for it, like it was meant to.",
    ],
    fr: [
      "L'historique de l'onglet Séries ne se charge plus tout seul dès que l'écran a fini de charger — il n'apparaît désormais que si tu tires vraiment vers le haut, au-delà du sommet de la liste.",
    ],
  },
  {
    version: "5.2.1",
    date: "2026-10-20",
    en: [
      "Fixed a blank strip of empty space at the bottom of the screen on an iPhone opened from its Home Screen bookmark (standalone mode) — the page could render taller than the actual visible screen there, pushing the bottom tab bar up off the true edge.",
    ],
    fr: [
      "Correction d'une bande vide en bas de l'écran sur un iPhone ouvert depuis son raccourci à l'écran d'accueil (mode autonome) — la page pouvait s'afficher plus haute que l'écran réellement visible, décalant la barre d'onglets du bas par rapport au vrai bord de l'écran.",
    ],
  },
  {
    version: "5.2.0",
    date: "2026-10-20",
    en: [
      "New: Rooms — create a small group to watch shows and movies together, found via the \"Rooms\" button on the Social tab. Invite people, and the next time you mark an episode or movie watched, you can share it with the room so it shows up for everyone in it.",
      "Rooms can get an optional icon, and you can link one to a show to see everyone's watching progress side by side.",
      "You're notified when someone shares something with a room you're in — a whole season shared at once is a single notification, not one per episode.",
      "A room's creator can edit it (name, icon, end date, linked show) or remove a member. Any member can also log something the room already watched together directly from the room screen, without needing to find it on its own page first.",
    ],
    fr: [
      "Nouveau : les Rooms — crée un petit groupe pour regarder des séries et films ensemble, accessible via le bouton \"Rooms\" de l'onglet Social. Invite des personnes, et la prochaine fois que tu marques un épisode ou un film comme vu, tu peux le partager avec la room pour qu'il apparaisse chez tout le monde.",
      "Une room peut avoir une icône optionnelle, et tu peux la lier à une série pour voir la progression de chacun côte à côte.",
      "Tu es notifié(e) quand quelqu'un partage quelque chose avec une room dont tu fais partie — une saison entière partagée d'un coup donne une seule notification, pas une par épisode.",
      "Le créateur d'une room peut la modifier (nom, icône, date de fin, série liée) ou retirer un membre. N'importe quel membre peut aussi ajouter directement depuis la room quelque chose déjà regardé ensemble, sans avoir à le retrouver sur sa propre page.",
    ],
  },
  {
    version: "5.1.14",
    date: "2026-10-19",
    en: [
      "Added \"See who's watched what\" — small icons on an episode's page and on a show's episode list for the people you follow who've already watched it, with hover tooltips showing their name on desktop. Off by default; you're asked once (new accounts during sign-up, existing accounts the next time you open the app) and can change it anytime in Settings.",
      "Fixed scrolling position resetting to the top when rotating your device (portrait/landscape) while browsing someone's full shows/movies list.",
    ],
    fr: [
      "Ajout de \"Voir qui a vu quoi\" — de petites icônes sur la page d'un épisode et sur la liste des épisodes d'une série pour les personnes que tu suis qui les ont déjà vus, avec une infobulle affichant leur nom au survol sur ordinateur. Désactivé par défaut ; on te le demande une fois (à l'inscription pour un nouveau compte, à la prochaine ouverture de l'appli pour un compte existant), modifiable à tout moment dans les réglages.",
      "Correction du défilement qui revenait en haut de la liste lors d'une rotation de l'appareil (portrait/paysage) en parcourant la liste complète des séries/films de quelqu'un.",
    ],
  },
  {
    version: "5.1.13",
    date: "2026-10-13",
    en: [
      "On someone else's profile, shows and movies you already have in your list now show a checkmark on the poster (tap it to add/remove, just like on your own \"View all\" pages).",
      "Movies on your own profile now display the same way as shows — removed the separate watched-checkmark overlay.",
      "Fixed the \"How did it make you feel?\" popup's last row of emotions sitting right against (or under) the home indicator on phone — it's pushed up out of the way now.",
    ],
    fr: [
      "Sur le profil de quelqu'un d'autre, les séries et films déjà dans ta liste affichent maintenant une coche sur le poster (appuie dessus pour ajouter/retirer, comme sur tes pages \"Voir tout\").",
      "Les films sur ton propre profil s'affichent maintenant comme les séries — suppression de l'overlay \"vu\" séparé.",
      "Correction de la dernière ligne d'émotions du popup \"Comment tu t'es senti(e) ?\" collée contre (voire sous) la barre d'accueil sur téléphone — elle est maintenant remontée.",
    ],
  },
  {
    version: "5.1.12",
    date: "2026-10-12",
    en: [
      "Recap (Monthly/Year) now loads instantly after the first time you check a given month/year — it's saved instead of being recomputed every single visit, on this device and any other you're signed into.",
    ],
    fr: [
      "Le bilan (mensuel/annuel) se charge maintenant instantanément après la première fois que tu consultes un mois/une année donné — il est sauvegardé au lieu d'être recalculé à chaque visite, sur cet appareil et tout autre où tu es connecté.",
    ],
  },
  {
    version: "5.1.11",
    date: "2026-10-12",
    en: [
      "Fixed unmarking an episode on a finished show not bringing it back to Watch Next/your list — it stayed stuck as \"Watched\" (same for a Paused/Dropped show) no matter what you unwatched.",
    ],
    fr: [
      "Correction d'un bug où décocher un épisode d'une série terminée ne la ramenait pas dans Watch Next/ta liste — elle restait bloquée sur \"Vue\" (pareil pour une série en pause/abandonnée), peu importe ce que tu décochais.",
    ],
  },
  {
    version: "5.1.10",
    date: "2026-10-01",
    en: [
      "Added a Monthly Recap — hours watched, episodes, movies, and your most-watched show/movie for any month you've finished, found on the Social tab. A small banner lets you know as soon as a new one's ready.",
      "Your Year recap now also shows any past year, anytime — previously it only worked during the late-December/mid-January window. That window is still when the current year's own Wrapped opens up.",
      "Sharing a recap now shares an actual photo card (with a blurred poster background) instead of plain text, so it looks right when posted to Instagram/etc.",
      "Fixed the year recap banner on your profile showing the wrong year during the first two weeks of January.",
    ],
    fr: [
      "Ajout d'un bilan mensuel — temps regardé, épisodes, films, et ta série/film le plus regardé pour n'importe quel mois déjà terminé, sur l'onglet Social. Une petite bannière te prévient dès qu'un nouveau est prêt.",
      "Ton bilan annuel montre maintenant aussi n'importe quelle année passée, à tout moment — avant ça ne marchait que pendant la fenêtre fin décembre/mi-janvier. Cette fenêtre reste nécessaire pour le bilan de l'année en cours.",
      "Partager un bilan partage maintenant une vraie photo (avec un fond flouté à partir d'un poster) au lieu de texte brut, pour que ça rende bien une fois posté sur Instagram/etc.",
      "Correction de la bannière de bilan annuel sur le profil qui affichait la mauvaise année pendant les deux premières semaines de janvier.",
    ],
  },
  {
    version: "5.1.9",
    date: "2026-09-29",
    en: [
      "Added favorite and \"add to my list\" buttons directly on the cards in Explore's and Profile's \"View all\" pages, so you don't have to open a show/movie first to act on it.",
      "\"View all\" cards (Explore search, Explore's \"View all\", and Profile's \"View all\") are now all the same, smaller size — 3 per row on a phone instead of 1–2.",
      "Fixed a Profile \"View all\" page not being centered when it only had a single card (or an uneven last row).",
      "Added a bit of margin to the \"Shows\"/\"Movies\" section titles in search results — they were sitting flush against the screen edge.",
      "The Social feed no longer hides a same-day binge of more than 25 episodes entirely — it now shows as \"watched 25+ episodes of [show]\" instead of the full episode-by-episode list.",
    ],
    fr: [
      "Ajout des boutons favori et \"ajouter à ma liste\" directement sur les cards des pages \"Voir tout\" de l'Explore et du Profil, plus besoin d'ouvrir une série/un film pour agir dessus.",
      "Les cards des pages \"Voir tout\" (recherche Explore, \"Voir tout\" de l'Explore, \"Voir tout\" du Profil) ont maintenant toutes la même taille, plus petite — 3 par ligne sur téléphone au lieu de 1-2.",
      "Correction d'une page \"Voir tout\" du Profil pas centrée quand elle n'avait qu'une seule card (ou une dernière rangée incomplète).",
      "Ajout d'une marge aux titres \"Séries\"/\"Films\" dans les résultats de recherche — ils étaient collés au bord de l'écran.",
      "Le fil Social ne masque plus entièrement un visionnage de plus de 25 épisodes en une journée — il affiche maintenant \"a regardé 25+ épisodes de [série]\" au lieu de la liste détaillée des épisodes.",
    ],
  },
  {
    version: "5.1.8",
    date: "2026-09-28",
    en: [
      "Fixed the report pop-up sometimes appearing below the page content on Movies and Episode screens, and sometimes off-center or barely dimmed on Movies — it now always shows centered on top with a darker backdrop, wherever you are on the page.",
      "Added tooltips on a show's page explaining what the star and \"...\" icons do.",
      "Watch Next now loads your Watch Later and Not Started shows first, before less important things like comments — noticeably faster.",
      "Badges no longer show a flood of \"unlocked\" alerts the first time you open the app — only when you actually just earned one.",
      "Shows are now cached and shared across users on the backend, so an already-tracked show loads faster for everyone.",
      "The sign-up confirmation message now mentions checking your spam folder.",
      "The \"watched\" checkmark on a movie's page is bigger and now properly aligned with the \"Watched on [date]\" label next to it.",
      "The Social feed no longer shows a giant list when someone adds more than 25 episodes at once.",
      "Reports in the admin panel now link directly to the reported show/episode/movie/comment.",
      "Added \"View all\" pages for Explore categories and for every list on a profile (yours and others') — a full scrollable grid instead of a single row, with a search-style genre filter.",
      "Fixed cards on these \"View all\" pages being way too big on a wide screen — they're now the same size as search results, with as many fitting per row as the screen allows, and centered.",
      "Fixed the Explore genre filter pills briefly turning into giant bars while switching genres.",
    ],
    fr: [
      "Correction de la pop-up de signalement qui apparaissait parfois sous le contenu de la page sur Films et Épisode, et parfois mal centrée ou à peine assombrie sur Films — elle s'affiche maintenant toujours centrée au-dessus avec un fond plus sombre, peu importe où tu es sur la page.",
      "Ajout de tooltips sur la page d'une série expliquant ce que font l'étoile et les trois petits points.",
      "Watch Next charge maintenant en priorité tes séries \"à regarder plus tard\" et \"pas commencées\" avant les éléments moins importants comme les commentaires — nettement plus rapide.",
      "Les badges n'affichent plus une avalanche d'alertes \"débloqué\" à la première ouverture de l'appli — seulement quand tu viens vraiment d'en gagner un.",
      "Les séries sont maintenant mises en cache et partagées entre utilisateurs côté serveur, donc une série déjà suivie se charge plus vite pour tout le monde.",
      "Le message de confirmation d'inscription mentionne maintenant de vérifier le dossier spam.",
      "La coche \"vu\" sur la page d'un film est plus grande et correctement alignée avec le texte \"Vu le [date]\" à côté.",
      "Le fil Social n'affiche plus une liste géante quand quelqu'un ajoute plus de 25 épisodes d'un coup.",
      "Les signalements dans le panneau admin renvoient maintenant directement vers la série/l'épisode/le film/le commentaire signalé.",
      "Ajout de pages \"Tout voir\" pour les catégories d'Explore et pour chaque liste d'un profil (le tien et ceux des autres) — une grille défilante complète au lieu d'une seule rangée, avec un filtre par genre façon recherche.",
      "Correction des cartes sur ces pages \"Tout voir\" qui étaient beaucoup trop grandes sur un écran large — elles ont maintenant la même taille que dans la recherche, avec autant de cartes par ligne que l'écran le permet, et centrées.",
      "Correction des pastilles de filtre par genre d'Explore qui se transformaient brièvement en barres géantes pendant le changement de genre.",
    ],
  },
  {
    version: "5.1.7",
    date: "2026-09-22",
    en: [
      "The web app now loads much faster when reopened from your iPhone's Home Screen after being fully closed — it no longer has to re-download everything from scratch every time.",
    ],
    fr: [
      "L'appli web se charge maintenant beaucoup plus vite quand tu la rouvres depuis l'écran d'accueil de ton iPhone après l'avoir complètement fermée — elle n'a plus besoin de tout retélécharger à chaque fois.",
    ],
  },
  {
    version: "5.1.6",
    date: "2026-09-22",
    en: [
      "Comments on a show/episode open faster on a repeat visit within the same session.",
      "Badge/streak progress updates faster after marking something watched — it no longer re-scans your whole watch history on every single action.",
    ],
    fr: [
      "Les commentaires d'une série/épisode s'ouvrent plus vite en cas de revisite dans la même session.",
      "La progression des badges/streaks se met à jour plus vite après avoir marqué quelque chose comme vu — elle ne rescanne plus tout ton historique à chaque action.",
    ],
  },
  {
    version: "5.1.5",
    date: "2026-09-22",
    en: [
      "Marking an episode watched no longer pops the History section into view — it updates there next time you revisit the tab instead.",
    ],
    fr: [
      "Marquer un épisode comme vu ne fait plus apparaître la section Historique à l'écran — elle se met à jour normalement la prochaine fois que tu reviens sur l'onglet.",
    ],
  },
  {
    version: "5.1.4",
    date: "2026-09-15",
    en: [
      "The Social feed no longer briefly shows \"?\" avatars and \"#12345\" show names before they load — each item now appears fully loaded, in small most-recent-first batches.",
      "Fixed Upcoming cards with several badges (e.g. PREMIERE + episode count) sometimes growing taller than the others and overlapping the card below.",
      "Opening a show or episode is faster — it no longer occasionally waits up to 10s behind background loading.",
      "Fixed Watch Next sometimes taking a while to drop an episode after marking a whole show as watched from its own page.",
    ],
    fr: [
      "Le fil Social n'affiche plus brièvement des avatars \"?\" et des noms de séries \"#12345\" avant leur chargement — chaque élément apparaît désormais entièrement chargé, par petits lots du plus récent au plus ancien.",
      "Correction des cartes de la liste Upcoming avec plusieurs badges (ex. PREMIÈRE + nombre d'épisodes) qui devenaient parfois plus grandes que les autres et chevauchaient la carte du dessous.",
      "Ouvrir une série ou un épisode est plus rapide — ça n'attend plus parfois jusqu'à 10s derrière le chargement en arrière-plan.",
      "Correction de Watch Next qui pouvait mettre du temps à retirer un épisode après avoir marqué toute une série comme vue depuis sa page.",
    ],
  },
  {
    version: "5.1.3",
    date: "2026-08-27",
    en: [
      "The Social feed now loads noticeably faster — recent activity shows up almost instantly, with details filling in right after.",
      "Watch Next now shows a loading indicator instead of a misleading empty message while your shows are still being fetched.",
    ],
    fr: [
      "Le fil Social se charge nettement plus vite — l'activité récente s'affiche presque instantanément, les détails se complètent juste après.",
      "Watch Next affiche désormais un indicateur de chargement au lieu d'un message vide trompeur pendant que tes séries sont encore en cours de récupération.",
    ],
  },
  {
    version: "5.1.2",
    date: "2026-08-21",
    en: [
      "Fixed the \"almost unlocked\" badge toast sometimes popping up several times in a row.",
      "The app now updates itself in the background when a new version ships — no more need to manually refresh to get the latest fixes.",
    ],
    fr: [
      "Correction du message \"presque débloqué\" qui pouvait parfois apparaître plusieurs fois d'affilée.",
      "L'appli se met désormais à jour toute seule en arrière-plan à chaque nouvelle version — plus besoin de rafraîchir manuellement pour profiter des derniers correctifs.",
    ],
  },
  {
    version: "5.1.1",
    date: "2026-08-21",
    en: [
      "New: \"binge\" badges — earned for days you really marathon a show (marking a whole season watched at once doesn't count).",
      "New: a heads-up toast when you're one action away from unlocking a badge.",
      "Fixed a bug where already-watched episodes on shows with a long viewing history could show up as unwatched again.",
      "\"For You\" recommendations in Discover now show up reliably.",
      "Several small fixes and polish across empty states, badges, and loading screens.",
    ],
    fr: [
      "Nouveau : des badges \"marathon\" — obtenus pour les journées où tu enchaînes vraiment les épisodes (marquer une saison entière vue d'un coup ne compte pas).",
      "Nouveau : un message quand tu es à un pas de débloquer un badge.",
      "Correction d'un bug où des épisodes déjà vus sur des séries à l'historique long pouvaient réapparaître comme non vus.",
      "Les recommandations \"Pour toi\" dans Découvrir s'affichent maintenant de façon fiable.",
      "Plusieurs petites corrections et améliorations sur les listes vides, les badges et les écrans de chargement.",
    ],
  },
  {
    version: "5.1.0",
    date: "2026-08-21",
    en: [
      'New: a "What\'s new" screen — see what changed at a glance, with a quick heads-up on the Shows tab after an update.',
      "New: genre badges — unlock badges for the shows and movies you watch by genre (Comedy, Romance, Drama, and more).",
      "Badges are now front and center on your profile, and unlock instantly the moment you earn them.",
    ],
    fr: [
      'Nouveau : un écran "Nouveautés" pour voir ce qui a changé, avec un message rapide sur l\'onglet Séries après une mise à jour.',
      "Nouveau : des badges par genre — débloque des badges selon les genres de séries et films que tu regardes (Comédie, Romance, Drame, et plus).",
      "Les badges sont maintenant mis en avant sur ton profil, et se débloquent instantanément dès que tu les obtiens.",
    ],
  },
  {
    version: "5.0.9",
    date: "2026-08-19",
    en: ["The \"Not started\" list now shows your most recently added shows first."],
    fr: ["La liste \"Pas commencées\" affiche maintenant tes ajouts les plus récents en premier."],
  },
  {
    version: "5.0.8",
    date: "2026-08-19",
    en: [
      "Fixed a bug where long-running shows (1000+ watched episodes) could lose track of what you'd already watched after restarting the app.",
    ],
    fr: [
      "Correction d'un bug où les séries très longues (plus de 1000 épisodes vus) pouvaient perdre la trace de ce que tu avais déjà vu après un redémarrage de l'appli.",
    ],
  },
  {
    version: "5.0.7",
    date: "2026-08-19",
    en: [
      "Discover now has separate TV and Movies tabs, so search results don't mix the two.",
      "Empty lists now offer a direct link to Discover shows or movies.",
      "Profile screen reorganized to be easier to scan.",
    ],
    fr: [
      "Découvrir a maintenant des onglets séparés Séries et Films, pour ne plus mélanger les résultats.",
      "Les listes vides proposent maintenant un lien direct pour découvrir des séries ou des films.",
      "Écran Profil réorganisé pour être plus lisible d'un coup d'œil.",
    ],
  },
  {
    version: "5.0.6",
    date: "2026-08-19",
    en: ["Show pages load noticeably faster thanks to a rebuilt caching layer."],
    fr: ["Les fiches séries se chargent nettement plus vite grâce à un système de cache repensé."],
  },
  {
    version: "5.0.5",
    date: "2026-08-08",
    en: ["New reaction: \"Loved\" ❤️, added to the quick-feeling picker."],
    fr: ["Nouvelle réaction : \"Adoré\" ❤️, ajoutée au sélecteur de ressenti rapide."],
  },
  {
    version: "5.0.4",
    date: "2026-08-06",
    en: [
      "Faster, lighter background sync so the app stays snappy between visits.",
    ],
    fr: [
      "Synchronisation en arrière-plan plus rapide et plus légère pour une appli plus fluide.",
    ],
  },
  {
    version: "5.0.3",
    date: "2026-08-06",
    en: [
      "The home screen now loads faster thanks to smarter background prefetching.",
    ],
    fr: [
      "L'écran d'accueil se charge plus vite grâce à un préchargement plus intelligent.",
    ],
  },
  {
    version: "5.0.2",
    date: "2026-08-06",
    en: ["Fixed a few caching issues affecting show data and TV Time imports."],
    fr: [
      "Correction de bugs de cache affectant les données des séries et les imports TV Time.",
    ],
  },
  {
    version: "5.0.1",
    date: "2026-08-04",
    en: [
      "Behind-the-scenes cleanup of how show data is refreshed — more reliable, less bandwidth.",
    ],
    fr: [
      "Nettoyage en coulisses du rafraîchissement des données — plus fiable, moins gourmand.",
    ],
  },
  {
    version: "5.0.0",
    date: "2026-08-04",
    en: [
      "New: an upcoming releases calendar, with month and week views.",
      "Improved support conversations and notifications.",
    ],
    fr: [
      "Nouveau : un calendrier des sorties à venir, avec vues mois et semaine.",
      "Amélioration des conversations avec le support et des notifications.",
    ],
  },
  {
    version: "4.8.5",
    date: "2026-08-04",
    en: [
      "A gentle prompt now invites you to add a show to your list before rating it.",
    ],
    fr: [
      "Une invitation apparaît désormais pour ajouter une série à ta liste avant de la noter.",
    ],
  },
  {
    version: "4.8.4",
    date: "2026-08-03",
    en: [
      "Profile, admin, and movie screens polished with several small fixes.",
    ],
    fr: [
      "Écrans profil, admin et films peaufinés avec plusieurs petites corrections.",
    ],
  },
  {
    version: "4.8.3",
    date: "2026-08-02",
    en: [
      "New: a celebratory toast when you finish a show.",
      "Comments got a visual refresh.",
    ],
    fr: [
      "Nouveau : un message de félicitations quand tu termines une série.",
      "Les commentaires ont eu un coup de neuf visuel.",
    ],
  },
  {
    version: "4.8.1",
    date: "2026-07-30",
    en: [
      "You can now pick your language directly from the sign-in and sign-up screens.",
    ],
    fr: [
      "Tu peux désormais choisir ta langue directement depuis les écrans de connexion et d'inscription.",
    ],
  },
];

export const APP_VERSION = CHANGELOG[0].version;
