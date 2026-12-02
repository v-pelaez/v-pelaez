// Builds the profile images: images/header-light.png, images/header-dark.png and images/avatar.png.
// Usage: npm run build:images -- [path/to/photo.jpg] [--preview <dir>]
// Without a photo only the headers are built. The photo is only read, never copied into the repo.
// Fonts are embedded from node_modules and rendering uses the installed Microsoft Edge through
// playwright-core (channel 'msedge'), so nothing is downloaded at render time.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const outDir = join(root, 'images')
const { values, positionals } = parseArgs({ allowPositionals: true, options: { preview: { type: 'string' } } })
const photo = positionals[0] ? resolve(positionals[0]) : null
const previewDir = values.preview ? resolve(values.preview) : null

// Colours copied from the portfolio tokens; `bar` in light is the orange bar of its social card.
const THEMES = {
  light: { bg: '#fbf1c7', fg: '#1d2021', muted: '#665c54', line: 'rgb(29 32 33 / 20%)', display: '#1d2021', hot: '#e03a1e', acid: '#00b894', bar: '#d65d0e' },
  dark: { bg: '#1d2021', fg: '#fbf1c7', muted: '#bdae93', line: 'rgb(251 241 199 / 18%)', display: '#fe8019', hot: '#8ec07c', acid: '#8ec07c', bar: '#e8731f' },
}

// 1280x320 CSS pixels at 2x: a 4:1 banner of 2560x640.
const HEADER = { width: 1280, height: 320, scale: 2 }

const AVATAR = {
  size: 460,
  // Side of each dither dot in final pixels.
  dot: 2,
  // Square crop around the face, as fractions of the source photo (centre and side relative to width).
  crop: { centerX: 0.395, centerY: 0.29, side: 0.79 },
  // Same levels and gamma as the portrait of the portfolio.
  black: 18,
  white: 232,
  gamma: 0.78,
  ink: [0x1d, 0x20, 0x21],
  paper: [0xfb, 0xf1, 0xc7],
}

function font(pkg, file) {
  const path = join(root, 'node_modules/@fontsource-variable', pkg, 'files', file)
  return `url(data:font/woff2;base64,${readFileSync(path).toString('base64')}) format('woff2')`
}

const fontFaces = `
@font-face{font-family:'U';font-weight:200 900;src:${font('unbounded', 'unbounded-latin-wght-normal.woff2')}}
@font-face{font-family:'F';font-style:italic;font-weight:100 900;src:${font('fraunces', 'fraunces-latin-full-italic.woff2')}}`

// The name is one line; the P of the surname is the crossed letter, styled like CrossedHeading in the portfolio.
function headerHtml(c) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fontFaces}
*{margin:0;padding:0;box-sizing:border-box}
body{width:${HEADER.width}px;height:${HEADER.height}px;background:${c.bg};color:${c.fg};font-family:'U';position:relative;overflow:hidden;font-synthesis:none}
.row{position:absolute;left:56px;right:56px;display:flex;justify-content:space-between;align-items:baseline}
.top{top:26px}
.label{font-weight:600;font-size:19px;letter-spacing:.14em;text-transform:uppercase;color:${c.muted}}
.kicker{display:flex;align-items:center;gap:16px}
.kicker i{width:14px;height:14px;border-radius:50%;background:${c.acid};box-shadow:0 0 0 5px color-mix(in srgb,${c.acid} 30%,transparent);margin-left:5px}
h1{position:absolute;left:54px;top:81px;white-space:nowrap;font-weight:800;font-size:116px;line-height:1.05;letter-spacing:-.02em;text-transform:uppercase;color:${c.display}}
h1 .x{font-family:'F';font-style:italic;font-weight:300;font-size:1.45em;line-height:.6;letter-spacing:0;color:${c.hot};display:inline-block;position:relative;top:.09em;margin:0 .05em 0 .02em;transform:rotate(-4deg);font-variation-settings:'WONK' 1,'opsz' 144}
.rule{position:absolute;left:56px;right:56px;top:231px;height:1px;background:${c.line}}
.bottom{top:253px}
.role{font-weight:600;font-size:25px}
.stack{font-weight:400;font-size:20px;color:${c.muted}}
.place{font-family:'F';font-style:italic;font-weight:400;font-size:29px;color:${c.fg}}
.bar{position:absolute;left:0;right:0;bottom:0;height:14px;background:${c.bar}}
</style></head><body>
<div class="row top"><div class="label kicker"><i></i>Available for work</div><div class="place">Huelva, Spain</div></div>
<h1>Víctor <span class="x">P</span>eláez</h1>
<div class="rule"></div>
<div class="row bottom"><div class="role">Full-stack TypeScript developer</div><div class="stack">TypeScript · Vue · Nuxt · Node.js · PostgreSQL</div></div>
<div class="bar"></div>
</body></html>`
}

// The name has a fixed size; this fails the build if a font or text change makes it overflow.
async function checkFit(page) {
  const problems = await page.evaluate((max) => {
    const found = []
    for (const el of document.querySelectorAll('h1, .row > div')) {
      const box = el.getBoundingClientRect()
      if (box.left < 0 || box.right > max) found.push(`${el.textContent}: ${Math.round(box.left)}-${Math.round(box.right)}`)
    }
    for (const row of document.querySelectorAll('.row')) {
      const [a, b] = [...row.children].map((el) => el.getBoundingClientRect())
      if (a.right + 24 > b.left) found.push(`row overlaps: ${row.textContent}`)
    }
    for (const face of document.fonts) if (face.status !== 'loaded') found.push(`font not loaded: ${face.family}`)
    return found
  }, HEADER.width - 40)
  if (problems.length) throw new Error(`Header layout:\n${problems.join('\n')}`)
}

// Runs in the page: crop, levels, gamma and Floyd-Steinberg dithering to 1 bit at the final dot grid,
// then each dot is enlarged without smoothing so the result keeps exactly two colours.
async function dither({ src, cfg }) {
  const img = new Image()
  img.src = src
  await img.decode()
  const W = img.naturalWidth
  const H = img.naturalHeight
  const side = Math.min(cfg.crop.side * W, W, H)
  const sx = Math.min(Math.max(cfg.crop.centerX * W - side / 2, 0), W - side)
  const sy = Math.min(Math.max(cfg.crop.centerY * H - side / 2, 0), H - side)
  const n = cfg.size / cfg.dot
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = n
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  // Horizontal flip, as in the portfolio portrait.
  ctx.translate(n, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(img, sx, sy, side, side, 0, 0, n, n)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const px = ctx.getImageData(0, 0, n, n)
  const d = px.data
  const g = new Float32Array(n * n)
  for (let i = 0; i < g.length; i++) {
    const l = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]
    const v = Math.min(1, Math.max(0, (l - cfg.black) / (cfg.white - cfg.black)))
    g[i] = Math.pow(v, cfg.gamma) * 255
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      const old = g[i]
      const v = old < 128 ? 0 : 255
      const e = old - v
      g[i] = v
      if (x + 1 < n) g[i + 1] += (e * 7) / 16
      if (y + 1 < n) {
        if (x > 0) g[i + n - 1] += (e * 3) / 16
        g[i + n] += (e * 5) / 16
        if (x + 1 < n) g[i + n + 1] += e / 16
      }
    }
  }
  for (let i = 0; i < g.length; i++) {
    const c = g[i] === 0 ? cfg.ink : cfg.paper
    d.set([c[0], c[1], c[2], 255], i * 4)
  }
  ctx.putImageData(px, 0, 0)
  const final = document.createElement('canvas')
  final.width = final.height = cfg.size
  const out = final.getContext('2d')
  out.imageSmoothingEnabled = false
  out.drawImage(canvas, 0, 0, cfg.size, cfg.size)
  return final.toDataURL('image/png').split(',')[1]
}

// Avatar inside a circle at the sizes GitHub shows it, on both page backgrounds; the small ones also zoomed.
function circleCheckHtml(avatar) {
  const sample = (s) => `<figure><img src="${avatar}" width="${s}" height="${s}"><figcaption>${s}px</figcaption></figure>`
  const zoom = (s) => `<figure><canvas data-size="${s}" width="${s}" height="${s}" style="width:${s * 5}px;height:${s * 5}px"></canvas><figcaption>${s}px, zoom x5</figcaption></figure>`
  const row = (bg, fg) => `<div style="background:${bg};color:${fg}">${[260, 40, 20].map(sample).join('')}${[40, 20].map(zoom).join('')}</div>`
  return `<!doctype html><style>body{margin:0;font:14px sans-serif;width:830px}div{display:flex;gap:28px;align-items:flex-end;padding:24px}
figure{margin:0;text-align:center}img,canvas{border-radius:50%;display:block;margin:0 auto 6px}canvas{image-rendering:pixelated}</style>${row('#ffffff', '#1f2328')}${row('#0d1117', '#e6edf3')}`
}

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: HEADER.width, height: HEADER.height }, deviceScaleFactor: HEADER.scale })
  for (const [name, colours] of Object.entries(THEMES)) {
    await page.setContent(headerHtml(colours))
    await page.evaluate(() => document.fonts.ready)
    await checkFit(page)
    await page.screenshot({ path: join(outDir, `header-${name}.png`) })
    console.log(`header-${name}.png ${HEADER.width * HEADER.scale}x${HEADER.height * HEADER.scale}`)
  }
  await page.close()

  if (!photo) {
    console.log('No photo given: avatar.png not rebuilt.')
  } else {
    const avatarPage = await browser.newPage({ viewport: { width: 830, height: 200 }, deviceScaleFactor: 1 })
    const src = `data:image/jpeg;base64,${readFileSync(photo).toString('base64')}`
    const data = await avatarPage.evaluate(dither, { src, cfg: AVATAR })
    writeFileSync(join(outDir, 'avatar.png'), Buffer.from(data, 'base64'))
    console.log(`avatar.png ${AVATAR.size}x${AVATAR.size}`)
    if (previewDir) {
      mkdirSync(previewDir, { recursive: true })
      const avatar = `data:image/png;base64,${data}`
      await avatarPage.setContent(circleCheckHtml(avatar))
      await avatarPage.evaluate(async (avatar) => {
        const img = new Image()
        img.src = avatar
        await img.decode()
        for (const canvas of document.querySelectorAll('canvas')) {
          const ctx = canvas.getContext('2d')
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        }
      }, avatar)
      await avatarPage.screenshot({ path: join(previewDir, 'avatar-circle-check.png'), fullPage: true })
    }
  }
} finally {
  await browser.close()
}
