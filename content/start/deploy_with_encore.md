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
Starting a new project? With [Encore CLI v2](https://encore.dev/docs/installation) and Node.js 24 or later, use the [`typescript-adonisjs` template](https://github.com/encoredev/examples/tree/cloud-sdk/services/typescript-adonisjs) to try a working API.

```sh
encore app new my-app
cd my-app
encore service new backend -t typescript-adonisjs
encore run
```

In another terminal, run `curl http://backend.localhost:4000/backend` using the port Encore prints. Expect `{"hello":"world"}`. This template serves `/backend` through the local service proxy. Follow `backend/README.md` to expose those routes through a gateway. The rest of this guide adds Encore to an existing app instead.
:::

## Installation

Install the Encore CLI with Homebrew, or follow the [installation guide](https://encore.dev/docs/installation) for other platforms. The first time your application needs Postgres, Encore downloads and starts it locally.

```sh
brew install encoredev/tap/encore
```

Start in the root of your AdonisJS Git repository. This example assumes you use Lucid with Postgres. Install the Cloud SDK and the `pg` driver, and exclude your local secrets file from Git:

```sh
npm i @encore.dev/sdk@2 pg
printf '\nsecrets.user.toml\n' >> .gitignore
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

Use the `api` gateway URL and an Encore secret for `APP_KEY` when those variables are absent from the process environment. Keep your existing environment validation below these defaults. Remove the `DB_*` checks when switching to the connection string below.

```ts title="start/env.ts"
import { Env } from '@adonisjs/core/env'
import { secret } from '@encore.dev/sdk/config'
import { appMeta, gateway } from '@encore.dev/sdk/env'

const appKey = secret('AppKey')
const local = appMeta().environment.cloud === 'local'

const addr = process.env.ENCORE_LISTEN_ADDR
if (addr) {
  process.env.HOST = addr.slice(0, addr.lastIndexOf(':'))
  process.env.PORT = addr.slice(addr.lastIndexOf(':') + 1)
}

process.env.NODE_ENV ||= local ? 'development' : 'production'
process.env.HOST ||= '127.0.0.1'
process.env.PORT ||= '3333'
process.env.LOG_LEVEL ||= 'info'
process.env.APP_URL ||= gateway('api').url
process.env.SESSION_DRIVER ||= 'cookie'
process.env.APP_KEY ||= appKey()

export default await Env.create(new URL('../', import.meta.url), {
  // ...
})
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

If you already have a local `APP_KEY`, enter it when prompted. For a fresh development database, generate a random value with `openssl rand -hex 32`. Replacing a key can invalidate existing sessions and prevent decryption of previously encrypted values. The following command sets the key locally in `secrets.user.toml`.

```sh
encore secret set app.AppKey
encore run
```

With the application and its Postgres database running locally, you can access the API through the `api` gateway at `http://api.localhost:4000` and inspect request traces, logs and database queries in the development dashboard linked in your terminal.

Request an existing route, for example `curl -i http://api.localhost:4000/health` if you have a health check. Use the port Encore prints. If the gateway returns `404`, check the exposed path and your route in `start/routes.ts`. If startup fails, check `AppKey` and the Lucid migration output.

Migrations run every time the service starts. After adding a migration with `encore exec node ace make:migration`, restart `encore run` to apply it.

## Adding more infrastructure

If you already have `@adonisjs/redis` configured, you can also move that connection to Encore. For Redis, which AdonisJS uses for caching, sessions and queues, declare a Redis database with the Encore SDK and pass its connection details to `config/redis.ts` in place of the `REDIS_*` environment variables, removing them from `start/env.ts` as well.

```ts title="config/redis.ts"
import { defineConfig } from '@adonisjs/redis'
import type { InferConnections } from '@adonisjs/redis/types'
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

By default, [Redis](https://encore.dev/docs/ts/primitives/redis) acts as a cache whose keys may be evicted. For queues or sessions, use `new Database('cache', { persistent: true })`. Locally Redis runs next to Postgres. Deployments provision ElastiCache on AWS or Memorystore on Google Cloud. See also [Pub/Sub](https://encore.dev/docs/ts/primitives/pubsub), [object storage](https://encore.dev/docs/ts/primitives/object-storage) and [cron jobs](https://encore.dev/docs/ts/primitives/cron-jobs).

## Deploying to your own cloud

The example above creates a new database. Your existing rows stay in the original database. Plan a data migration before switching production traffic, or [keep using infrastructure you manage separately](https://encore.dev/docs/platform/migration/from-iac).

Deploying to your AWS or Google Cloud account requires [Encore Pro or Enterprise](https://encore.dev/pricing). Your provider bills you for compute, networking and managed Postgres (RDS or Cloud SQL), plus Redis if declared.

Sign in and link the application. Skip the link command if it is already linked. The default flow adds an `encore` Git remote.

```sh
encore auth login
encore platform link
```

Connect [AWS](https://encore.dev/docs/platform/deploy/aws) or [Google Cloud](https://encore.dev/docs/platform/deploy/gcp) in the [dashboard](https://app.encore.dev). Create a `production` environment with manual deployment. Set its key before deploying. For an existing installation, use the same production `APP_KEY` to preserve encrypted data.

```sh
encore secret set --env production app.AppKey
```

Stage any new migrations and, if you configured Redis, `config/redis.ts`. Review your changes, including your lockfile. Keep `.env` and `secrets.user.toml` out of the commit. The following commands assume npm, the default remote and a dedicated deployment branch. Check that the branch has no other deployment triggers.

```sh
git add .gitignore encore.app.json encore.gateway.json encore.service.json package.json package-lock.json bin/server.ts start/env.ts config/database.ts
git diff --cached --stat
git commit -m "Run AdonisJS with Encore"
git push encore HEAD:refs/heads/adonis-deploy
encore deploy new --env production --commit HEAD --wait
encore env list
```

The platform runs `build:encore`, and `start:encore` applies your migrations. Repeat the local request using the `api` gateway URL for `production` and check the response.

## See also

- [Deployment](./deployment.md) - Building and running AdonisJS applications in production
- [Using your web framework with Encore](https://encore.dev/docs/frameworks) - How Encore runs services built with existing frameworks
- [Deploying to your own cloud](https://encore.dev/docs/platform/deploy/own-cloud) - Connecting an AWS or GCP account to the Encore Platform
