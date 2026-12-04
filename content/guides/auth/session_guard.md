---
description: Learn how to authenticate users using the session guard in AdonisJS.
---

# Session guard

This guide covers session-based authentication in AdonisJS. You will learn:

- How to configure the session guard
- How to log users in and out
- How to protect routes from unauthenticated access
- How to access the authenticated user
- How to implement "Remember Me" functionality
- How to prevent logged-in users from accessing guest-only pages

## Overview

The session guard uses the [@adonisjs/session](../basics/session.md) package to track logged-in users. When a user logs in, their identifier is stored in the session, and a cookie is sent to the browser. On subsequent requests, the session middleware reads this cookie and restores the authenticated state.

Sessions and cookies have been the standard for web authentication for decades. Use the session guard when building server-rendered applications or SPAs hosted on the same top-level domain as your API (for example, your app at `example.com` with an API at `api.example.com`).

## Configuring the guard

Authentication guards are defined in `config/auth.ts`. The following example shows a session guard configuration:
```ts title="config/auth.ts"
import { defineConfig } from '@adonisjs/auth'
import { sessionGuard, sessionUserProvider } from '@adonisjs/auth/session'

const authConfig = defineConfig({
  default: 'web',
  guards: {
    web: sessionGuard({
      useRememberMeTokens: false,
      provider: sessionUserProvider({
        model: () => import('#models/user'),
      }),
    }),
  },
})

export default authConfig
```

The `sessionGuard` method creates an instance of the [SessionGuard](https://github.com/adonisjs/auth/blob/10.x/modules/session_guard/guard.ts) class. It accepts a user provider and an optional configuration object for remember me tokens.

The `sessionUserProvider` method creates an instance of [SessionLucidUserProvider](https://github.com/adonisjs/auth/blob/10.x/modules/session_guard/user_providers/lucid.ts), which uses a Lucid model to find users during authentication.

## Logging in

Use the `auth.use('web').login()` method to create a session for a user. The method accepts a User model instance and stores their identifier in the session.
```ts title="app/controllers/session_controller.ts"
import User from '#models/user'
import type { HttpContext } from '@adonisjs/core/http'

export default class SessionController {
  async store({ request, auth, response }: HttpContext) {
    /**
     * Get credentials from request body
     */
    const { email, password } = request.only(['email', 'password'])

    /**
     * Verify credentials using the AuthFinder mixin
     */
    const user = await User.verifyCredentials(email, password)

    /**
     * Create session for the user
     */
    await auth.use('web').login(user)

    /**
     * Redirect to a protected page
     */
    return response.redirect('/dashboard')
  }
}
```

The `auth.use('web')` method returns the guard instance configured under the name `web` in your `config/auth.ts` file.

:::pack{name="login"}
:::

## Logging out

Use the `auth.use('web').logout()` method to destroy the user's session. If the user has an active remember me token, it will also be deleted.
```ts title="app/controllers/session_controller.ts"
import type { HttpContext } from '@adonisjs/core/http'

export default class SessionController {
  async destroy({ auth, response }: HttpContext) {
    await auth.use('web').logout()
    return response.redirect('/login')
  }
}
```

## Protecting routes

Use the `auth` middleware to protect routes from unauthenticated users. The middleware is registered in `start/kernel.ts` under the named middleware collection:
```ts title="start/kernel.ts"
import router from '@adonisjs/core/services/router'

export const middleware = router.named({
  auth: () => import('#middleware/auth_middleware'),
})
```

Apply the middleware to routes that require authentication:
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('dashboard', ({ auth }) => {
    return `Welcome ${auth.user!.fullName}`
  })
  .use(middleware.auth())
```

By default, the auth middleware authenticates using the `default` guard from your config. To specify guards explicitly, pass them as an option:
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('dashboard', ({ auth }) => {
    return `Welcome ${auth.user!.fullName}`
  })
  .use(
    middleware.auth({
      guards: ['web', 'api'],
    })
  )
```

When multiple guards are specified, authentication succeeds if any of them authenticates the request.

### Handling authentication errors

When the auth middleware cannot authenticate a request, it throws the [E_UNAUTHORIZED_ACCESS](https://github.com/adonisjs/auth/blob/10.x/src/errors.ts#L21) exception. The exception is converted to an HTTP response using content negotiation:

- Requests with `Accept: application/json` receive an array of error objects.
- Requests with `Accept: application/vnd.api+json` receive errors formatted per the JSON API specification.
- Server-rendered applications redirect to `/login` with the error message flashed under the `error` key. You can customize this path in `app/middleware/auth_middleware.ts`.

The redirect forwards the current query string to the login page. For GET navigational requests, it also stores the current URL in the session. See [redirecting to the intended URL](#redirecting-to-the-intended-url) to send users back after login.

## Accessing the authenticated user

After authentication, the user instance is available via `auth.user`. This property is populated when using the `auth` middleware, the `silent_auth` middleware, or when manually calling `auth.authenticate()` or `auth.check()`.
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('dashboard', async ({ auth }) => {
    const user = auth.user!
    return await user.getAllMetrics()
  })
  .use(middleware.auth())
```

### Avoiding non-null assertions

If you prefer not to use the non-null assertion operator (`!`), use the `auth.getUserOrFail()` method instead. It returns the user or throws [E_UNAUTHORIZED_ACCESS](../../reference/exceptions.md#e_unauthorized_access):
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('dashboard', async ({ auth }) => {
    const user = auth.getUserOrFail()
    return await user.getAllMetrics()
  })
  .use(middleware.auth())
```

### Checking authentication status

Use the `auth.isAuthenticated` property to check if the current request is authenticated:
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('dashboard', async ({ auth }) => {
    if (auth.isAuthenticated) {
      return await auth.user!.getAllMetrics()
    }
  })
  .use(middleware.auth())
```

### Silent authentication

The `silent_auth` middleware works like the `auth` middleware but doesn't throw an exception when the user is unauthenticated. The request continues normally, allowing you to optionally use authentication data when available.

This is useful for pages that work for both guests and authenticated users, such as a homepage that shows personalized content for logged-in users.

Register the middleware in your router middleware stack:
```ts title="start/kernel.ts"
import router from '@adonisjs/core/services/router'

router.use([
  // ...other middleware
  () => import('#middleware/silent_auth_middleware'),
])
```

### Accessing the user in Edge templates

The [initialize auth middleware](./introduction.md#the-initialize-auth-middleware) shares the `ctx.auth` object with Edge templates. Access the authenticated user via `auth.user`:
```edge
@if(auth.isAuthenticated)
  <p>Hello {{ auth.user.email }}</p>
@end
```

On public pages that aren't protected by the auth middleware, call `auth.check()` to attempt authentication before accessing `auth.user`:
```edge
{{-- Check if user is logged in without requiring authentication --}}
@eval(await auth.check())

<header>
  @if(auth.isAuthenticated)
    <p>Hello {{ auth.user.email }}</p>
  @else
    <a href="/login">Sign in</a>
  @end
</header>
```

The `auth.check()` method only uses the default guard. Use `auth.checkUsing()` to try multiple guards in order. It stops at the first guard that authenticates the request and returns `false` when none of them does.
```ts title="start/routes.ts"
import router from '@adonisjs/core/services/router'

router.get('/', async ({ auth, view }) => {
  await auth.checkUsing(['web', 'api'])

  /**
   * Name of the guard that authenticated the request
   */
  console.log(auth.authenticatedViaGuard)

  return view.render('pages/home')
})
```

## Remember me

The "Remember Me" feature keeps users logged in after their session expires by storing a long-lived token in a cookie. When the session expires, AdonisJS uses this token to automatically recreate the session.

### Creating the tokens table

Remember me tokens are stored in the database. Create a migration for the tokens table:
```sh
node ace make:migration remember_me_tokens
```
```ts title="database/migrations/TIMESTAMP_create_remember_me_tokens_table.ts"
import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'remember_me_tokens'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments()
      table
        .integer('tokenable_id')
        .notNullable()
        .unsigned()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE')

      table.string('hash').notNullable().unique()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.timestamp('expires_at').notNullable()
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
```

### Configuring the token provider

Assign the `DbRememberMeTokensProvider` to your User model:
```ts title="app/models/user.ts"
import { UserSchema } from '#database/schema'
import hash from '@adonisjs/core/services/hash'
import { compose } from '@adonisjs/core/helpers'
import { withAuthFinder } from '@adonisjs/auth/mixins/lucid'
import { DbRememberMeTokensProvider } from '@adonisjs/auth/session'

export default class User extends compose(UserSchema, withAuthFinder(hash)) {
  static rememberMeTokens = DbRememberMeTokensProvider.forModel(User)
}
```

### Enabling remember me tokens

Enable the feature in your guard configuration:
```ts title="config/auth.ts"
import { defineConfig } from '@adonisjs/auth'
import { sessionGuard, sessionUserProvider } from '@adonisjs/auth/session'

const authConfig = defineConfig({
  default: 'web',
  guards: {
    web: sessionGuard({
      useRememberMeTokens: true,
      rememberMeTokensAge: '2 years',
      provider: sessionUserProvider({
        model: () => import('#models/user'),
      }),
    }),
  },
})

export default authConfig
```

### Generating tokens during login

Pass a boolean as the second argument to `login()` to generate a remember me token:
```ts title="app/controllers/session_controller.ts"
import User from '#models/user'
import type { HttpContext } from '@adonisjs/core/http'

export default class SessionController {
  async store({ request, auth, response }: HttpContext) {
    const { email, password } = request.only(['email', 'password'])
    const user = await User.verifyCredentials(email, password)

    await auth.use('web').login(
      user,
      !!request.input('remember_me')
    )

    return response.redirect('/dashboard')
  }
}
```

### Remember me without Lucid

The `DbRememberMeTokensProvider` works only with a Lucid model. When your users come from another data layer, such as Prisma, the user provider stores the remember me tokens itself. The session guard accepts any user provider that implements the `SessionWithTokensUserProviderContract` interface. Next to `findById` and `createUserForGuard`, the interface has four methods to create, verify, recycle, and delete tokens.

You do not write the token logic yourself. The `RememberMeToken` class, exported from `@adonisjs/auth/session`, creates the secret and its hash, decodes the cookie value, and checks the hash and the expiry date. Your provider only reads and writes the rows of the tokens table.

The following Prisma models map to the `users` table and to the `remember_me_tokens` table from [Creating the tokens table](#creating-the-tokens-table). The client is generated in the `database/prisma` folder, so the app imports it with the `#database/prisma/client` alias.

```prisma title="prisma/schema.prisma"
generator client {
  provider = "prisma-client"
  output   = "../database/prisma"
}

model User {
  id               Int               @id @default(autoincrement())
  email            String            @unique
  password         String
  rememberMeTokens RememberMeToken[]

  @@map("users")
}

model RememberMeToken {
  id          Int      @id @default(autoincrement())
  tokenableId Int      @map("tokenable_id")
  hash        String   @unique
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")
  expiresAt   DateTime @map("expires_at")
  user        User     @relation(fields: [tokenableId], references: [id], onDelete: Cascade)

  @@map("remember_me_tokens")
}
```

The user provider imports the Prisma client from `app/services/prisma.ts`. Create that file as the [Prisma documentation](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/introduction) shows for your database. The guard recycles a token each time it restores a session from it, so a stolen copy of a used token stops working. The provider recycles a token by deleting its row and creating a new token, which is what `DbRememberMeTokensProvider` does.

```ts title="app/auth/prisma_user_provider.ts"
import prisma from '#services/prisma'
import { symbols } from '@adonisjs/auth'
import type { Secret } from '@adonisjs/core/helpers'
import { RememberMeToken } from '@adonisjs/auth/session'
import type {
  User,
  RememberMeToken as RememberMeTokenRow,
} from '#database/prisma/client'
import type {
  SessionGuardUser,
  SessionWithTokensUserProviderContract,
} from '@adonisjs/auth/types/session'

class PrismaUserProvider implements SessionWithTokensUserProviderContract<User> {
  declare [symbols.PROVIDER_REAL_USER]: User

  /**
   * Converts a row of the "remember_me_tokens" table to a token.
   * Pass the secret only for a new token, so that the token
   * has a value to write in the cookie.
   */
  #toRememberMeToken(row: RememberMeTokenRow, secret?: Secret<string>) {
    return new RememberMeToken({
      identifier: row.id,
      tokenableId: row.tokenableId,
      hash: row.hash,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      expiresAt: row.expiresAt,
      secret,
    })
  }

  async createUserForGuard(user: User): Promise<SessionGuardUser<User>> {
    return { getId: () => user.id, getOriginal: () => user }
  }

  async findById(identifier: string | number | BigInt) {
    const user = await prisma.user.findUnique({
      where: { id: Number(identifier) },
    })

    if (!user) {
      return null
    }

    return this.createUserForGuard(user)
  }

  async createRememberToken(user: User, expiresIn: string | number) {
    /**
     * Creates a random secret of 40 characters and its hash.
     * The table stores only the hash.
     */
    const transientToken = RememberMeToken.createTransientToken(user.id, 40, expiresIn)

    const row = await prisma.rememberMeToken.create({
      data: {
        tokenableId: user.id,
        hash: transientToken.hash,
        expiresAt: transientToken.expiresAt,
      },
    })

    return this.#toRememberMeToken(row, transientToken.secret)
  }

  async verifyRememberToken(tokenValue: Secret<string>) {
    /**
     * Splits the cookie value into the token id and the secret.
     * A value that is not a valid token returns null.
     */
    const decodedToken = RememberMeToken.decode(tokenValue.release())
    if (!decodedToken) {
      return null
    }

    const id = Number(decodedToken.identifier)
    if (!Number.isInteger(id)) {
      return null
    }

    const row = await prisma.rememberMeToken.findUnique({ where: { id } })
    if (!row) {
      return null
    }

    const token = this.#toRememberMeToken(row)
    if (!token.verify(decodedToken.secret) || token.isExpired()) {
      return null
    }

    return token
  }

  async recycleRememberToken(
    user: User,
    tokenIdentifier: string | number | BigInt,
    expiresIn: string | number
  ) {
    await this.deleteRemeberToken(user, tokenIdentifier)
    return this.createRememberToken(user, expiresIn)
  }

  async deleteRemeberToken(user: User, tokenIdentifier: string | number | BigInt) {
    const { count } = await prisma.rememberMeToken.deleteMany({
      where: { id: Number(tokenIdentifier), tokenableId: user.id },
    })

    return count
  }
}

export const prismaUserProvider = new PrismaUserProvider()
```

:::note
The interface spells the delete method `deleteRemeberToken`. Use this exact name, or TypeScript reports that the class does not implement the interface.
:::

Use the provider in place of `sessionUserProvider`, and keep `useRememberMeTokens: true`.

```ts title="config/auth.ts"
import { defineConfig } from '@adonisjs/auth'
import { sessionGuard, sessionUserProvider } from '@adonisjs/auth/session' // [!code --]
import { sessionGuard } from '@adonisjs/auth/session' // [!code ++]
import { prismaUserProvider } from '../app/auth/prisma_user_provider.js' // [!code ++]

const authConfig = defineConfig({
  default: 'web',
  guards: {
    web: sessionGuard({
      useRememberMeTokens: true,
      rememberMeTokensAge: '2 years',
      provider: sessionUserProvider({ // [!code --]
        model: () => import('#models/user'), // [!code --]
      }), // [!code --]
      provider: prismaUserProvider, // [!code ++]
    }),
  },
})

export default authConfig
```

The `login()` method now accepts a Prisma user object. Pass `true` as the second argument to create a remember me token, as [Generating tokens during login](#generating-tokens-during-login) shows. After login, `auth.user` is the Prisma user object.

## Redirecting to the intended URL

When unauthenticated users try to access a protected page, the auth middleware redirects them to the login page. After login, you will want to send them back to the page they originally requested instead of a generic dashboard.

### Forced login flow

When the auth middleware rejects an unauthenticated request, it automatically stores the current URL in the session before redirecting to the login page. This happens for GET, navigational (non-AJAX) requests that matched a route. No changes to your auth middleware are needed.

In your login controller, use `toIntendedRoute()` to redirect after successful authentication. It reads the stored URL from the session and falls back to the provided default.

```ts title="app/controllers/session_controller.ts"
import User from '#models/user'
import type { HttpContext } from '@adonisjs/core/http'

export default class SessionController {
  async store({ request, auth, response }: HttpContext) {
    const { email, password } = request.only(['email', 'password'])
    const user = await User.verifyCredentials(email, password)

    await auth.use('web').login(user)

    /**
     * Redirect to the page the user was trying to access,
     * or dashboard if no intended URL was stored
     */
    return response.redirect().toIntendedRoute('dashboard')
  }
}
```

### Voluntary login flow

When a user voluntarily clicks a login link from a public page, the current URL can be passed as a query parameter. The login page handler stores it in the session using `session.setIntendedUrl()`, which validates the URL to prevent open redirects.

```edge title="resources/views/components/layouts/marketing.edge"
<a href="{{ route('auth.login', {}, { qs: { intended: request.url(true) } }) }}">
  Login
</a>
```

```ts title="app/controllers/session_controller.ts"
import type { HttpContext } from '@adonisjs/core/http'

export default class SessionController {
  async show({ request, session, view }: HttpContext) {
    const intended = request.input('intended')
    if (intended) {
      session.setIntendedUrl(intended)
    }

    return view.render('auth/login')
  }
}
```

After login, `toIntendedRoute()` and `toIntended()` work the same way regardless of how the intended URL was stored.

## Guest middleware

The guest middleware redirects authenticated users away from pages like `/login` or `/register`. This prevents users from creating multiple sessions on a single device.
```ts title="start/routes.ts"
import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'

router
  .get('/login', () => {
    // Show login form
  })
  .use(middleware.guest())
```

By default, the middleware checks authentication using the `default` guard. To specify guards explicitly:
```ts title="start/routes.ts"
router
  .get('/login', () => {
    // Show login form
  })
  .use(
    middleware.guest({
      guards: ['web', 'admin_web'],
    })
  )
```

Configure the redirect path for authenticated users in `app/middleware/guest_middleware.ts`.

## Events

The session guard emits events during authentication. See the [events reference guide](../../reference/events.md#session_authauthentication_succeeded) for the complete list.
