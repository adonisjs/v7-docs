---
description: Learn how to build, test and deploy an AdonisJS application to your own AWS or GCP account with Encore, without writing separate infrastructure code.
---

# Deploying with Encore

This guide covers developing and deploying AdonisJS applications with Encore. You will learn how to:

- Add Encore to an existing AdonisJS application
- Configure Lucid to use a Postgres database managed by Encore
- Run Lucid migrations when the application starts
- Configure environment variables and store the `APP_KEY` as a secret
- Build and deploy your application to your own cloud account

## Overview

Encore is a development platform that lets you and your AI agents build, test and deploy applications to your own AWS or GCP account without writing separate infrastructure code.

Infrastructure dependencies such as databases, queues and storage buckets are declared directly in your AdonisJS application with Encore's open-source Cloud SDK, and provisioned both locally and in your own cloud, along with the networking and permissions between them.

![Your AdonisJS application, Encore, and the databases, storage, queues and other infrastructure provisioned in your AWS or GCP account](./deploy_with_encore_diagram.png)

Your existing routes, controllers, middleware, Lucid models and migrations stay as they are. Adding Encore takes three small JSON files, a few `package.json` scripts and changes to `bin/server.ts`, `start/env.ts` and your database configuration.

:::tip
Starting a new project? The [`typescript-adonisjs` template](https://github.com/encoredev/examples/tree/main/services/typescript-adonisjs) creates an AdonisJS API service with this setup already in place.

```sh
encore app new my-app
cd my-app
encore service new backend -t typescript-adonisjs
```
:::

## Installation

Install the Encore CLI with Homebrew, or follow the [installation guide](https://encore.dev/docs/install) for other platforms. The first time your application needs Postgres, Encore downloads and starts it locally.

```sh
brew install encoredev/tap/encore
```

Install the Encore SDK and the `pg` driver in your AdonisJS application:

```sh
npm i @encore.dev/sdk pg
```

## Configuring the Encore app

Create `encore.app.json` next to your `package.json`, along with `encore.gateway.json` for the `api` gateway that receives incoming HTTP requests.

```json title="encore.app.json"
{
  "$schema": "https://encore.dev/schemas/app.schema.json"
}
```

```json title="encore.gateway.json"
{
  "name": "api"
}
```

Then describe your AdonisJS application as a service, the unit Encore runs, builds and deploys, in `encore.service.json`. The `dev`, `build` and `start` properties name the scripts Encore runs in development, to build a release and to start it once deployed. `api.specs` declares that the service serves HTTP on every path, and the `expose` rule routes all requests on the `api` gateway to it (`{*rest}` matches any path).

```json title="encore.service.json"
{
  "name": "app",
  "lang": "typescript",
  "dev": { "script": "dev:encore" },
  "build": { "script": "build:encore" },
  "start": ["npm", "run", "start:encore"],
  "api": {
    "specs": [{ "type": "http", "prefix": "/", "name": "app" }],
    "expose": [{ "gateway": "api", "path": "/{*rest}" }]
  }
}
```

Both `dev:encore` and `start:encore` apply your migrations before starting the server, relying on the [exclusive locking](./deployment.md#database-migrations) of AdonisJS migrations when several instances start at once. `build:encore` runs the regular AdonisJS build and places the result in `$ENCORE_OUTPUT_DIR`, the directory Encore sets during a build and packages for deployment.

```json title="package.json"
{
  "scripts": {
    "dev:encore": "node ace migration:run && node ace serve --hmr",
    "build:encore": "node ace build && cp -R build/. \"$ENCORE_OUTPUT_DIR\" && cd \"$ENCORE_OUTPUT_DIR\" && npm install --omit=dev",
    "start:encore": "node ace migration:run --force && node bin/server.js"
  }
}
```

## Configuring the environment

Encore passes each service the address to listen on in the `ENCORE_LISTEN_ADDR` environment variable as `host:port`, while AdonisJS reads `HOST` and `PORT`. Copy the address over at the top of `start/env.ts`, so that Ace commands such as `migration:run` see the same values as the server.

Deployed environments don't have your `.env` file, so give them defaults in the same place and read the `APP_KEY` from an Encore secret. Values set in `.env` still take precedence, which keeps local development unchanged.

```ts title="start/env.ts"
import { Env } from '@adonisjs/core/env'
import { secret } from '@encore.dev/sdk/config'

const appKey = secret('AppKey')

const addr = process.env.ENCORE_LISTEN_ADDR
if (addr) {
  process.env.HOST = addr.slice(0, addr.lastIndexOf(':'))
  process.env.PORT = addr.slice(addr.lastIndexOf(':') + 1)
}

process.env.NODE_ENV ||= 'production'
process.env.LOG_LEVEL ||= 'info'
process.env.APP_URL ||= 'https://api.example.com'
process.env.SESSION_DRIVER ||= 'cookie'
process.env.APP_KEY ||= appKey()

export default await Env.create(new URL('../', import.meta.url), {
  // ...
})
```

Set the secret's value for your production environments with the Encore CLI, which reads it from stdin.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))" | encore secret set --service app --type production AppKey
```

## Updating the HTTP server entrypoint

Wrap the HTTP server in `bin/server.ts` with `instrumentHTTP` to get request traces, and replace the `SIGTERM` listener with `onShutdown`, which lets in-flight requests finish before the process exits.

```ts title="bin/server.ts"
await import('reflect-metadata')
const { createServer } = await import('node:http')
const { Ignitor, prettyPrintError } = await import('@adonisjs/core/ignitor')
const { instrumentHTTP } = await import('@encore.dev/sdk/tracing/node')
const { onShutdown } = await import('@encore.dev/sdk/shutdown')

// APP_ROOT and IMPORTER stay as they are

new Ignitor(APP_ROOT, { importer: IMPORTER })
  .tap((app) => {
    app.booting(async () => {
      await import('#start/env')
    })
    onShutdown(() => app.terminate())
  })
  .httpServer()
  .start((handler) => createServer(instrumentHTTP(handler)))
  .catch((error) => {
    process.exitCode = 1
    prettyPrintError(error)
  })
```

## Configuring the database

Declare a Postgres database using the Encore SDK and configure Lucid with the connection string provided by Encore in place of the existing `DB_*` environment variables, which you can then remove from `start/env.ts`. The connection uses the database's admin access, since your migrations create and alter tables.

```ts title="config/database.ts"
import app from '@adonisjs/core/services/app'
import { defineConfig } from '@adonisjs/lucid'
import { Database } from '@encore.dev/sdk/storage/postgres'

const db = new Database('app')

const dbConfig = defineConfig({
  connection: 'pg',

  connections: {
    pg: {
      client: 'pg',
      connection: { connectionString: db.admin().connectionString },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },
      debug: app.inDev,
    },
  },
})

export default dbConfig
```

:::note
Pass the connection string through the `connectionString` property. Locally, Postgres is reached over a Unix socket, and the `pg` driver ignores the socket path in a plain connection string.
:::

## Running the application locally

Start the app from the root of your AdonisJS application.

```sh
encore run
```

With the application and its Postgres database running locally, you can access the API through the `api` gateway at `http://api.localhost:4000` and inspect request traces, logs and database queries in the development dashboard linked in your terminal.

Migrations run every time the service starts, so after adding one with `node ace make:migration`, restart `encore run` to apply it.

## Adding more infrastructure

Other resources are declared the same way. For Redis, which AdonisJS uses for caching, sessions and queues, declare a Redis database with the Encore SDK and pass its connection details to `config/redis.ts` in place of the `REDIS_*` environment variables, removing them from `start/env.ts` as well.

```ts title="config/redis.ts"
import { defineConfig } from '@adonisjs/redis'
import { InferConnections } from '@adonisjs/redis/types'
import { Database } from '@encore.dev/sdk/storage/redis'

const cache = new Database('cache')
const url = new URL(cache.connectionString)

const redisConfig = defineConfig({
  connection: 'main',

  connections: {
    main: {
      host: url.hostname,
      port: Number(url.port),
      username: decodeURIComponent(url.username) || undefined,
      password: decodeURIComponent(url.password) || undefined,
      db: Number(url.pathname.slice(1) || 0),
      tls: url.protocol === 'rediss:' ? {} : undefined,
      keyPrefix: '',
      retryStrategy(times) {
        return times > 10 ? null : times * 50
      },
    },
  },
})

export default redisConfig

declare module '@adonisjs/redis/types' {
  export interface RedisConnections extends InferConnections<typeof redisConfig> {}
}
```

Without options, the database behaves as a cache whose keys may be evicted, so pass `{ persistent: true }` when it backs queues or sessions. Locally it runs next to Postgres, and deployments provision ElastiCache on AWS or Memorystore on GCP. Pub/Sub, object storage and cron jobs are covered in the [Encore SDK documentation](https://encore.dev/docs/ts).

## Deploying to your own cloud

Deployments go through the Encore Platform, which builds each pushed Git commit with your `build:encore` script and provisions the infrastructure in an AWS or GCP account you connect in the [Encore dashboard](https://app.encore.dev), including a managed Postgres database (RDS or Cloud SQL) and the networking and permissions around it. Log in with an Encore account, link your application and deploy a branch to an environment.

```sh
encore auth login
encore platform link --new
encore deploy new --env production --branch main
```

## See also

- [Deployment](./deployment.md) - Building and running AdonisJS applications in production
- [Using your web framework with Encore](https://encore.dev/docs/frameworks) - How Encore runs services built with existing frameworks
- [Deploying to your own cloud](https://encore.dev/docs/platform/deploy/own-cloud) - Connecting an AWS or GCP account to the Encore Platform
