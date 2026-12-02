# Profile images

`build-images.mjs` generates the files in `images/`, which are committed so the profile README needs no build step.

| File | Size | Used for |
| --- | --- | --- |
| `images/header-light.png`, `images/header-dark.png` | 2560 x 640 | README header, picked by the colour scheme of the visitor |
| `images/avatar.png` | 460 x 460 | GitHub avatar (uploaded by hand): 1-bit dithered portrait |

Requirements: Node 24 or newer and an installed Microsoft Edge (driven through `playwright-core`, no browser download).

```bash
npm install
npm run build:images                      # headers only
npm run build:images -- <path/to/photo>   # headers and avatar
npm run build:images -- <path/to/photo> --preview <dir outside the repo>   # also an avatar circle check
```

The source photo stays outside this repository: the script only reads it, and `.gitignore` excludes JPEG files. The crop in `AVATAR.crop` is tuned to that photo.

Fonts (Unbounded and Fraunces, both under the SIL Open Font License) come from the `@fontsource-variable` packages. Versions are pinned exactly, and `.npmrc` only accepts releases at least 7 days old.
