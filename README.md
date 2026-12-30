<p align="center"><a href="https://leiaperch.github.io/sous-le-ciseau/"><img src="docs/images/statue.jpg" alt="A gothic statue lit in a gallery drawn with points of light" width="100%"></a></p>

<h1 align="center">Sous le ciseau</h1>

<p align="center">A museum visit made of particles, played by scrolling.<br>
<a href="https://leiaperch.github.io/sous-le-ciseau/">Live demo</a> · <a href="https://www.altaxia.fr/projets/sous-le-ciseau/">Project page</a> · <a href="README.fr.md">Lire en français</a></p>

"Under the chisel" is a visit to a fictional sculpture exhibition at the Maison Lapis in Lyon. Scrolling walks you down a nave of four rooms: stone, marble, bronze and painting. The walls and arches are drawn with points of light, and the works appear as you get close. The interface is in French.

| | |
|---|---|
| ![The nave, drawn with points of light](docs/images/nave.jpg) | ![The block of marble, made of particles](docs/images/particles.jpg) |
| ![The finished marble bust](docs/images/bust.jpg) | ![A bronze horse head](docs/images/bronze.jpg) |
| ![Seurat's painting, half covered in dots](docs/images/seurat.jpg) | ![Caillebotte's painting once finished](docs/images/caillebotte.jpg) |

## The visit

- In the marble room, 65,536 simulated particles gather into a rough block, which is carved into a bust and then polished.
- In the painting room, four public domain canvases paint themselves as you walk past: Seurat, Van Gogh, Caillebotte and Monet. Each one follows its painter's technique, down to the order of the strokes. Scroll back and the paint comes off.
- You can enter with or without sound. Chisel strikes, footsteps and room echo are all generated in the browser.

| Action | Control |
|---|---|
| Move forward | Scroll |
| Look around | Drag |
| Change room | Left and right arrows, or the room buttons |

## How it works

```mermaid
flowchart LR
  A[Scroll] --> B[Camera path<br>four rooms]
  B --> C[GPU particles<br>gallery and marble]
  B --> D[Painting shader]
  E[Web workers<br>stroke recipes] --> D
  C --> F[Image and sound]
  D --> F
```

- [`tour.js`](src/tour.js) holds the whole visit: rooms, works, camera keyframes and the moment each work appears.
- [`gallery.js`](src/gallery.js) samples walls, fluted columns and vaults directly from their equations, with more points along edges and joints. The whole gallery is a single draw call.
- [`gpgpu.js`](src/gpgpu.js) stores the position and speed of each marble particle in textures that the graphics card rewrites every frame, with gravity, bounce and a push from the pointer.
- [`paint-recipes.js`](src/paint-recipes.js) works out the strokes once, in a web worker: brush direction, order and the moment the brush reaches each pixel. The shader then only has to reveal them.
- The Kuwahara filter behind the brushwork uses integral images, so its cost per pixel does not depend on the size of the brush.
- [`sound.js`](src/sound.js) synthesises every sound with Web Audio and places it in space around the visitor.
- Touch devices get 16,384 marble particles, and camera sway is turned off when the system asks for reduced motion.

## Run it

Node.js is required.

```bash
npm install
npm run dev
```

The site opens on http://localhost:5173. `npm run build` writes the minified files to `public/`.

Built with three.js, GLSL and esbuild, without a framework. Code comments are in French.

## Credits and rights

- Design and code: Altaxia
- Sculptures: [Gothic Statue](https://polyhaven.com/a/gothic_statue) by Benny Weimer, [Marble Bust 01](https://polyhaven.com/a/marble_bust_01) by Rico Cilliers, [Horse Head](https://polyhaven.com/a/horse_head) and [Bull Head](https://polyhaven.com/a/bull_head) by Tina, all from Poly Haven, CC0
- Paintings: Georges Seurat, Vincent van Gogh, Gustave Caillebotte and Claude Monet, public domain, files from Wikimedia Commons
- Simplex noise: Ian McEwan, Ashima Arts, MIT

The code has no open source licence. You are welcome to read it and run it; please ask before reusing it.
