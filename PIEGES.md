# PIEGES — Alarmes

## À retenir
(10 lignes max, les plus importantes en haut)
- [2026-12-22] Modif d'interface = `docs/` seulement : incrémenter `VERSION` (docs/app.js) et `docs/version.json` — Faire plutôt : pousser `docs/`, web.yml publie `web-v<version>` et l'appli se met à jour sans APK. Ne pas toucher `package.json` dans ce cas : cela relancerait un APK.
- [2026-12-22] « natif » de docs/version.json = build APK minimal — Faire plutôt : ne le relever que si l'interface appelle une fonction native nouvelle ; sauvegarde exportée avant tout nouvel APK.
- [2026-12-22] Deux alarmes à la même heure sont le cas normal (rappels de 20:00) — Faire plutôt : `AlarmService.group` les garde toutes ; ne jamais remplacer celle qui sonne.
- [2026-12-22] realme peut forcer l'arrêt de l'appli et effacer ses alarmes (« Optimisation de la veille ») — Faire plutôt : garder la garde (KeepAliveService), le journal, et la reprogrammation complète à l'ouverture.
- [2026-12-22] Base illisible ≠ aucune alarme — Faire plutôt : `DB.must` + `showBroken`, ne jamais envoyer un programme vide à Android dans ce cas.
- [2026-12-22] Tout ce qui sert à sonner doit être lisible téléphone verrouillé — Faire plutôt : stockage protégé `AlarmStore.early()`, composants `directBootAware`, son de secours dans res/raw.
- [2026-12-22] Calendrier de l'épouse et semaines A/B : ne pas changer la logique « jours du calendrier » sans demander.
- [2026-12-22] Clé de signature fournie par les secrets GitHub (alias « alarmes ») — Faire plutôt : ne jamais la régénérer.
- [2026-12-22] Avant de publier : `python3 tests/test_alarmes.py`, et pour le natif pousser une branche `essai/…` (émulateur Android 13, mise à jour depuis la 1.25 et redémarrage verrouillé compris ; captures dans la branche temporaire `essai-captures`, à supprimer après).

## Pièges rencontrés
- [2026-12-22] Roulette d'heure : son minuteur de 110 ms survivait au redessin et lisait une position 0, d'où des rappels à 00:00 — vérifier `isConnected` et valider les rouleaux avant tout clic (`wheelFlush`).
- [2026-12-22] Import : les clés de séances identiques dépendaient des lignes déjà passées, donc changeaient avec le temps — numéroter avant de filtrer, reconnaître par séance + jour.
- [2026-12-22] Android refuse plus de 500 alarmes par appli : 400 lui sont confiées, `AlarmStore.arm` ajoute la suivante à chaque sonnerie.
- [2026-12-22] Avec le plugin `@capacitor/app`, le bouton Retour ne quitte plus l'appli tout seul : écouteur `backButton` obligatoire.
- [2026-12-22] `./gradlew assembleDebugAndroidTest` échoue sur le module Cordova : préfixer par `:app:`.
