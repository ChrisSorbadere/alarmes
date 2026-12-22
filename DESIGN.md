# DESIGN — Alarmes

**Direction : Cadran** (choisie le 22/12/2026). Sobre, chiffres énormes, lisible au réveil.

- **Signature** : le cadran de 24 h avec les sonneries du jour ; l'heure de chaque alarme porte la couleur d'urgence.
- **Police** : Archivo 400 / 600 / 800 (licence OFL, `docs/fonts/LICENSE-Archivo.txt`), aussi dans `android/app/src/main/res/font`.
- **Couleurs** : variables en tête de `docs/style.css`. Fond #f6f6f3 / #121212, encre #141414 / #f3f2ee, action #d6311c / #ff6a52.
- **Urgence** (clair / sombre) : urgent #d6311c / #ff6a52, important #b35c00 / #f0a04b, normal #1c7a46 / #5cc48a, info #1f62a8 / #7db4ee. Couleur perso ajustée par `readable()`.
- **Écran d'alarme** (`AlarmActivity.java`) : couleur d'urgence le jour, sombre de 21 h à 8 h, contraste minimal 4,6:1.
- **Formes** : rayon 6 px, listes à filets (pas de cartes empilées), « + » et interrupteurs ronds.
- **Toucher** : 44 px minimum, 58 px pour Reporter, 76 px pour Arrêter.
- **On s'interdit** : émojis comme icônes (sprite SVG dans `index.html`), dégradés, texte coupé sans raison, date lointaine sans année.
