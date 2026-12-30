<p align="center"><a href="https://leiaperch.github.io/sous-le-ciseau/"><img src="docs/images/statue.jpg" alt="Une statue gothique éclairée dans une galerie dessinée en points de lumière" width="100%"></a></p>

<h1 align="center">Sous le ciseau</h1>

<p align="center">Une visite de musée en particules, qui avance au défilement.<br>
<a href="https://leiaperch.github.io/sous-le-ciseau/">Démo en ligne</a> · <a href="https://www.altaxia.fr/projets/sous-le-ciseau/">Page du projet</a> · <a href="README.md">Read in English</a></p>

On visite une exposition de sculpture fictive, la Maison Lapis à Lyon. Le défilement fait avancer dans une nef de quatre salles : la pierre, le marbre, le bronze et la peinture. Les murs et les arches sont dessinés en points de lumière, et les œuvres apparaissent quand on s'en approche.

| | |
|---|---|
| ![La nef, dessinée en points de lumière](docs/images/nave.jpg) | ![Un buste de marbre qui se forme en particules](docs/images/particles.jpg) |
| ![Le buste de marbre terminé](docs/images/bust.jpg) | ![Une tête de cheval en bronze](docs/images/bronze.jpg) |
| ![Le tableau de Seurat, à moitié couvert de points](docs/images/seurat.jpg) | ![Le tableau de Caillebotte terminé](docs/images/caillebotte.jpg) |

## La visite

- Dans la salle du marbre, un buste se forme à partir de 65 536 particules simulées, puis devient une pierre polie.
- Dans la salle de la peinture, quatre toiles du domaine public se peignent au passage : Seurat, Van Gogh, Caillebotte et Monet. Chacune suit la technique de son peintre, jusqu'à l'ordre des touches. Si on revient en arrière, la peinture s'efface.
- On entre avec ou sans le son. Les coups de ciseau, les pas et l'écho de la salle sont tous générés dans le navigateur.

| Action | Commande |
|---|---|
| Avancer | Défiler |
| Regarder autour | Glisser |
| Changer de salle | Flèches gauche et droite, ou boutons des salles |

## Fonctionnement

```mermaid
flowchart LR
  A[Défilement] --> B[Trajet de caméra<br>quatre salles]
  B --> C[Particules sur GPU<br>galerie et marbre]
  B --> D[Shader de peinture]
  E[Web workers<br>recettes de touches] --> D
  C --> F[Image et son]
  D --> F
```

- [`tour.js`](src/tour.js) contient toute la visite : salles, œuvres, images-clés de la caméra et moment où chaque œuvre apparaît.
- [`gallery.js`](src/gallery.js) tire les murs, les colonnes cannelées et les voûtes directement de leurs équations, avec plus de points sur les arêtes et les joints. Toute la galerie tient en un seul appel de dessin.
- [`gpgpu.js`](src/gpgpu.js) range la position et la vitesse de chaque particule de marbre dans des textures que la carte graphique réécrit à chaque image, avec gravité, rebond et poussée du pointeur.
- [`paint-recipes.js`](src/paint-recipes.js) calcule les touches une seule fois, dans un web worker : direction du pinceau, ordre et instant où il atteint chaque pixel. Le shader n'a plus qu'à les révéler.
- Le filtre de Kuwahara qui donne le coup de pinceau utilise des images intégrales, donc son coût par pixel ne dépend pas de la taille du pinceau.
- [`sound.js`](src/sound.js) synthétise tous les sons avec Web Audio et les place dans l'espace autour du visiteur.
- Les écrans tactiles reçoivent 16 384 particules de marbre, et le balancement de la caméra s'arrête quand le système demande moins d'animations.

## Lancer le projet

Il faut Node.js.

```bash
npm install
npm run dev
```

Le site s'ouvre sur http://localhost:5173. `npm run build` écrit les fichiers minifiés dans `public/`.

Fait avec three.js, GLSL et esbuild, sans framework.

## Crédits et droits

- Conception et code : Altaxia
- Sculptures : [Gothic Statue](https://polyhaven.com/a/gothic_statue) de Benny Weimer, [Marble Bust 01](https://polyhaven.com/a/marble_bust_01) de Rico Cilliers, [Horse Head](https://polyhaven.com/a/horse_head) et [Bull Head](https://polyhaven.com/a/bull_head) de Tina, toutes de Poly Haven, CC0
- Tableaux : Georges Seurat, Vincent van Gogh, Gustave Caillebotte et Claude Monet, domaine public, fichiers de Wikimedia Commons
- Bruit simplex : Ian McEwan, Ashima Arts, MIT

Le code n'a pas de licence libre. Il peut être lu et lancé ; pour réutiliser quelque chose, merci de demander.
