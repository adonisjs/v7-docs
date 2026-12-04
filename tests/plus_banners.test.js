import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Edge } from 'edge.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const banners = JSON.parse(readFileSync(`${root}content/plus_banners/db.json`, 'utf8'))

/**
 * Each page that shows a banner, the banner, and the heading that
 * comes right after the banner.
 */
const pages = [
  ['content/guides/auth/introduction.md', 'auth', '## Choosing an auth guard'],
  ['content/guides/auth/social_authentication.md', 'social-auth', '## Installation'],
  ['content/guides/auth/session_guard.md', 'login', '## Logging out'],
  ['content/guides/auth/authorization.md', 'workspaces', '## Installation'],
  ['content/start/dev_environment.md', 'flow', '## TypeScript setup'],
  ['content/start/introduction.md', 'flow', '## Who is AdonisJS for?'],
]

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll("'", '&#x27;').replaceAll('"', '&quot;')
}

test('the flow banner has the label "AI", and each other banner has "SHORTCUT!"', () => {
  assert.deepEqual(
    banners.map((banner) => [banner.name, banner.label]),
    [
      ['auth', 'SHORTCUT!'],
      ['social-auth', 'SHORTCUT!'],
      ['login', 'SHORTCUT!'],
      ['workspaces', 'SHORTCUT!'],
      ['flow', 'AI'],
    ]
  )
})

test('the list has the five banners, each linked to its offer on plus.adonisjs.com', () => {
  assert.deepEqual(
    banners.map((banner) => [banner.name, banner.url]),
    [
      ['auth', 'https://plus.adonisjs.com/feature-packs'],
      ['social-auth', 'https://plus.adonisjs.com/feature-packs'],
      ['login', 'https://plus.adonisjs.com/feature-packs'],
      ['workspaces', 'https://plus.adonisjs.com/feature-packs'],
      ['flow', 'https://plus.adonisjs.com/flow'],
    ]
  )
})

test('each page shows its banner once, right before the next heading', () => {
  for (const [page, name, nextHeading] of pages) {
    const content = readFileSync(`${root}${page}`, 'utf8')
    const directives = content.match(/^:::pack\{.*\}$/gm) ?? []

    assert.deepEqual(directives, [`:::pack{name="${name}"}`], page)
    assert.ok(
      content.includes(`:::pack{name="${name}"}\n:::\n\n${nextHeading}\n`),
      `${page} shows the banner before "${nextHeading}"`
    )
  }
})

test('the directive renders the label, the text, the link text and the URL of the banner from the list', async () => {
  const edge = new Edge()
  edge.mount(`${root}resources/views`)

  for (const banner of banners) {
    const html = await edge.render('components/markdown/pack', {
      name: banner.name,
      plusBanners: {
        findByName: (name) => banners.find((item) => item.name === name),
      },
    })

    assert.match(html, new RegExp(`>\\s*${banner.label}\\s*</span>`), banner.name)
    assert.ok(html.includes(escapeHtml(banner.text)), banner.name)
    assert.ok(html.includes(`href="${banner.url}"`), banner.name)
    assert.match(html, new RegExp(`>\\s*${banner.linkText}\\s*</a>`), banner.name)
    assert.ok(!html.includes('$'), `${banner.name} shows no price`)
  }
})
