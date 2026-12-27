# Sites by others

How two sites were built with the package, without changing their code. Only `vite.compat.config.ts` is added. The results are on the [test site](https://sas-news.github.io/webspatial-compat-demo/).

| Site | Commit | Licence |
| --- | --- | --- |
| [georgebutler/webspatial-shop](https://github.com/georgebutler/webspatial-shop) | `7520318` | MIT; models from [Poly Haven](https://polyhaven.com/license), CC0 |
| [SYBIOTE/Minesweeper-Web-Spatial](https://github.com/SYBIOTE/Minesweeper-Web-Spatial) | `4bfbfcd` | MIT according to its README; no licence file |

1. Clone the site, run `npm install --legacy-peer-deps`, and add this package as a tarball.
2. Copy `vite.compat.config.ts.txt` to `vite.compat.config.ts`.
3. `BASE=/path/ npx vite build -c vite.compat.config.ts`
4. Minesweeper also needs its `index.html` in `minefield/`. The 3D version is `minefield/?difficulty=beginner&mode=3d`.
