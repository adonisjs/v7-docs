import vine from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { Collection } from '@adonisjs/content'
import { loaders } from '@adonisjs/content/loaders'

/**
 * The AdonisJS Plus banners that a docs page shows with the
 * `:::pack{name="<banner>"}` directive. Each banner has its label, its
 * text, its link text and its URL here, so that no page repeats them.
 */
export const plusBanners = Collection.create({
  cache: app.inProduction,
  loader: loaders.jsonLoader(app.makePath('content/plus_banners/db.json')),
  schema: vine.array(
    vine.object({
      name: vine.string(),
      label: vine.string(),
      text: vine.string(),
      linkText: vine.string(),
      url: vine.string().url(),
    })
  ),
  views: {
    /**
     * Returns the banner with the given name. Throws for an unknown
     * name, so that a typo in a directive fails the build of the docs.
     */
    findByName(banners, name: string) {
      const banner = banners.find((item) => item.name === name)
      if (!banner) {
        throw new Error(`Unknown AdonisJS Plus banner "${name}" in a ":::pack" directive`)
      }
      return banner
    },
  },
})
