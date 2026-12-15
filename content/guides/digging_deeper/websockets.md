---
description: Learn how to define WebSocket channels, send messages and acknowledgements, broadcast events, and track presence with AdonisJS Socket.
---

# WebSockets

This guide covers WebSockets in AdonisJS. You will learn how to:

- Install and configure `@adonisjs/socket`
- Define channels and subscribe to them with a typed browser client
- Send messages, handle acknowledgements, and whisper to other subscribers
- Broadcast events to a channel or to all connected clients
- Authenticate connections and authorize individual subscriptions
- Track online users with presence channels
- Manage subscriptions in React and Vue
- Test broadcasts with the Socket fake
- Synchronize channels across multiple servers using Redis
- Monitor connections with health checks and OpenTelemetry

## Overview

A WebSocket lets the browser and the server send messages to each other over a single, long-lived connection. For example, in a chat application, you can use the same connection to send a message, receive a reply from the server, and see messages from other people in the room.

AdonisJS Socket attaches to your application's HTTP server. You organize events into **channels**. A browser can subscribe to several channels over one connection, and each channel decides who can join and which events it accepts.

If you only need to push updates from the server and prefer to send browser requests over HTTP, see [Server-Sent Events](./server_sent_events.md).

## Installation

The package requires Node.js 24 or later and `@adonisjs/core` 7.6 or later in the 7.x series. Install and configure it using the following command:

```sh
node ace add @adonisjs/socket
```

:::disclosure{title="See steps performed by the add command"}

1. Installs `@adonisjs/socket`, which includes the browser client.
2. Registers the service provider and the Assembler hook in `adonisrc.ts`.

    ```ts title="adonisrc.ts"
    {
      providers: [
        // ... other providers
        {
          file: () => import('@adonisjs/socket/provider'),
          environment: ['web', 'test'],
        },
      ],
      hooks: {
        init: [
          // ... other hooks
          () => import('@adonisjs/socket/assembler_hook'),
        ],
      },
    }
    ```

3. Creates the `app/channels` directory and registers the `#channels/*` import alias in `package.json`.

    ```json title="package.json"
    {
      "imports": {
        "#channels/*": "./app/channels/*.js"
      }
    }
    ```

:::

## Configuration

By default, the server accepts WebSocket connections from the same origin at `/socket`. The `add` command doesn't create a configuration file. You can use the [basic example](#basic-example) without configuring anything else.

To change the defaults, create `config/socket.ts`. For example, you can enable a heartbeat to detect connections that have dropped without closing.

```ts title="config/socket.ts"
import { defineConfig } from '@adonisjs/socket'

export default defineConfig({
  websocket: {
    path: '/socket',
    pingInterval: '25s',
    pingTimeout: '5s',
  },
})
```

The following options go inside the `websocket` object.

::::options

:::option{name="path" dataType="string"}
The path that accepts WebSocket connections. Defaults to `/socket`. If you change it, set the same `path` on the [browser client](#client-configuration-options).
:::

:::option{name="origin" dataType="boolean | string | string[] | function"}
The browser origins allowed to connect. When your frontend runs on a different origin, [list the origins you trust](#browser-origins).
:::

:::option{name="middleware" dataType="array"}
Lazy imports of HTTP middleware to run during the upgrade request. By default, the server doesn't run any middleware.
:::

:::option{name="authenticate" dataType="function"}
Resolves the user for the connection. By default, guests can connect. See [Authenticating connections](#authenticating-connections).
:::

:::option{name="pingInterval" dataType="Duration"}
How often the server sends a ping. Defaults to `25s` if you set only `pingTimeout`.
:::

:::option{name="pingTimeout" dataType="Duration"}
How long the server waits for a pong before closing the connection. Defaults to `5s` if you set only `pingInterval`. Omit both options to disable the heartbeat.
:::

::::

You can also set [resource limits](#resource-limits) inside `websocket`. To [synchronize multiple instances](#multi-instance-synchronization), configure `transport` at the top level alongside `websocket`.

## Basic example

The following channel lets a client request the current server time. The `static pattern` property names the channel, and the `@onMessage` decorator associates the `time` event with a method.

```ts title="app/channels/clock_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import { onMessage } from '@adonisjs/socket/decorators'

export default class ClockChannel extends BaseChannel {
  static pattern = 'clock'

  @onMessage('time')
  getTime() {
    return new Date().toISOString()
  }
}
```

Run `node ace serve --hmr` to generate the `AppSocket` type. In the browser, open a connection, subscribe to `clock`, and use `sendWithAck()` to receive the method's return value.

```ts title="resources/js/app.ts"
import { Socket } from '@adonisjs/socket/client'
import type { AppSocket } from '../../.adonisjs/client/socket.js'

const socket = new Socket<AppSocket>()
await socket.connect()

const clock = socket.channel('clock')
await clock.subscribe()

const time = await clock.sendWithAck('time')
console.log(time)
```

## Defining channels

A channel is a class that extends `BaseChannel`. Export it as the default export of a file ending in `_channel.ts` inside `app/channels`. The [Assembler hook](#type-safety) discovers channels in this directory and its subdirectories, so you don't have to register them manually.

The first type argument to `BaseChannel` describes the [authenticated user](#authentication). The second maps server event names to their payloads. For example, a public announcements channel can use `unknown` for the user and declare a single `announcement` event.

```ts title="app/channels/announcements_channel.ts"
import { BaseChannel } from '@adonisjs/socket'

type ServerEvents = {
  announcement: { title: string }
}

export default class AnnouncementsChannel extends BaseChannel<unknown, ServerEvents> {
  static pattern = 'announcements'
}
```

### Channel patterns

The typed client takes the declared pattern and a separate parameter object. You can use a single optional parameter or wildcard at the end of a pattern.

| Server pattern | Client call |
| --- | --- |
| `announcements` | `socket.channel('announcements')` |
| `chat/:roomId` | `socket.channel('chat/:roomId', { roomId: 'general' })` |
| `threads/:threadId?` | `socket.channel('threads/:threadId?', {})` |
| `files/*` | `socket.channel('files/*', { wildcard: 'docs/guides/start' })` |

An untyped `new Socket()` accepts concrete names such as `socket.channel('chat/general')`.

### Channel parameters

Each matching name identifies a separate group of subscribers. For example, `chat/general` and `chat/support` use the same class, but a broadcast to one room doesn't reach the other. Inside a handler, `this.channelName` contains the full name and `this.params` contains the matched parameters as strings.

The client calls a wildcard parameter `wildcard`, but the server exposes it under the key `'*'`. If the client omits an optional parameter, the key is absent from `this.params`.

| Pattern | `this.channelName` | `this.params` |
| --- | --- | --- |
| `chat/:roomId` | `chat/general` | `{ roomId: 'general' }` |
| `threads/:threadId?` | `threads` | `{}` |
| `threads/:threadId?` | `threads/42` | `{ threadId: '42' }` |
| `files/*` | `files/docs/guides/start` | `{ '*': 'docs/guides/start' }` |

For example, the following handler returns the path captured by the wildcard, including the slashes between segments.

```ts title="app/channels/files_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import { onMessage } from '@adonisjs/socket/decorators'

export default class FilesChannel extends BaseChannel {
  static pattern = 'files/*'

  @onMessage('path')
  getPath() {
    return this.params['*']
  }
}
```

### Static properties and channel options

Use the following static properties to configure a channel. They apply to every subscription that matches its pattern.

::::options

:::option{name="pattern" dataType="string"}
The required channel name or pattern. Use a string literal so the generator can infer the client parameters.
:::

:::option{name="middlewares" dataType="Middleware[]"}
An ordered list of [channel middleware](#channel-middleware) that authorize a subscription. By default, any connected client can subscribe.
:::

:::option{name="options.presence" dataType="boolean"}
Set `static options = { presence: true }` and implement `getPresenceInfo()` to [track channel members](#presence-channels). Presence is disabled by default.
:::

::::

### Dependency injection and lifecycle hooks

The [IoC container](../concepts/dependency_injection.md) creates a channel instance for each subscription. Use `@inject()` to receive dependencies in the constructor. The `onJoin` and `onLeave` hooks run for each socket that joins or leaves, even when several sockets belong to the same user.

```ts title="app/channels/project_channel.ts"
import { inject } from '@adonisjs/core'
import { Logger } from '@adonisjs/core/logger'
import { BaseChannel } from '@adonisjs/socket'
import type { AuthenticatedSocket } from '@adonisjs/socket/types'

@inject()
export default class ProjectChannel extends BaseChannel {
  static pattern = 'projects/:projectId'

  constructor(private readonly logger: Logger) {
    super()
  }

  async onJoin(socket: AuthenticatedSocket) {
    this.logger.info({ socketId: socket.id, projectId: this.params.projectId }, 'Joined project')
  }

  async onLeave(socket: AuthenticatedSocket) {
    this.logger.info({ socketId: socket.id, channel: this.channelName }, 'Left project')
  }
}
```

## Connecting the client

Create one `Socket` instance and reuse it across channels. Export it without opening a connection so pages that import the module can decide when to connect. This is especially useful when [only signed-in users can connect](#connecting-after-sign-in).

```ts title="resources/js/socket.ts"
import { Socket } from '@adonisjs/socket/client'
import type { AppSocket } from '../../.adonisjs/client/socket.js'

export const socket = new Socket<AppSocket>()
```

Call `connect()` when the page needs the connection. It returns a promise that resolves when the connection opens. Calling it again while connected reuses the existing connection.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

await socket.connect()
```

### Listening for connection changes

Read `socket.state` for the current state (`connecting`, `connected`, or `disconnected`) or `socket.connected` for a boolean. Register listeners before calling `connect()` to observe the initial connection.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

socket.onStateChange((state) => console.log('Connection:', state))
socket.on('connect', () => console.log('Connected'))
socket.on('disconnect', () => console.log('Disconnected'))

await socket.connect()
```

### Removing connection listeners

Both `on()` and `onStateChange()` return a function that removes the listener. For events registered with `on()`, you can also pass the original callback to `off()`.

```ts title="resources/js/connection_status.ts"
import { socket } from './socket.js'

export function showConnectionStatus(element: HTMLElement) {
  element.textContent = socket.state
  const stop = socket.onStateChange((state) => {
    element.textContent = state
  })

  function onDisconnect() {
    console.log('Connection closed')
  }

  socket.on('disconnect', onDisconnect)

  return () => {
    stop()
    socket.off('disconnect', onDisconnect)
  }
}
```

### Automatic reconnection

After an interruption, the client reconnects and rejoins its channels. Authentication and channel middleware run again. Pending acknowledgements fail and the server doesn't replay missed events. If your chat stores messages, fetch any messages you missed after rejoining the room.

### Closing the connection

Call `disconnect()` when the user signs out. It closes the connection without retrying and releases all manually managed channels. After connecting again, get fresh instances with `socket.channel()` and register your listeners again.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

socket.disconnect()
```

### Client configuration options

Pass an options object to the `Socket` constructor. If the server runs on another origin, specify its URL and [allow the browser's origin](#browser-origins) on the server.

```ts title="resources/js/socket.ts"
import { Socket } from '@adonisjs/socket/client'
import type { AppSocket } from '../../.adonisjs/client/socket.js'

export const socket = new Socket<AppSocket>({
  url: 'https://api.example.com',
  path: '/socket',
  onResubscribeError({ channel, error }) {
    console.error(`Could not rejoin ${channel}`, error.message)
  },
})
```

::::options

:::option{name="url" dataType="string"}
The server URL. Defaults to `window.location.origin` in the browser.
:::

:::option{name="path" dataType="string"}
The WebSocket endpoint. Defaults to `/socket` and must match `websocket.path` on the server.
:::

:::option{name="autoReconnect" dataType="boolean"}
Whether to retry after an unexpected disconnect. Defaults to `true`.
:::

:::option{name="reconnectDelay" dataType="number"}
Upper bound for the first retry delay in milliseconds. Defaults to `250`. The client waits a random amount of time between half this value and the full value.
:::

:::option{name="reconnectMaxDelay" dataType="number"}
Maximum retry delay in milliseconds. The upper bound doubles with each attempt until it reaches this value. Defaults to `5000`.
:::

:::option{name="shouldReconnect" dataType="function"}
Receives the `CloseEvent` and returns whether the client should reconnect. By default, an explicit server disconnect (`4000`) stops retries. Application shutdown (`1001`) and service restarts (`1012`) allow retries.
:::

:::option{name="onResubscribeError" dataType="function"}
Receives the channel name and error when the server rejects an automatic subscription. For example, a user may have lost access to a room while offline.
:::

::::

## Subscribing to channels

The `channel()` method returns a local channel instance. It doesn't contact the server until you call `subscribe()`. Repeated calls to `channel()` for the same name return the same instance on that connection.

### Creating a subscription

Call `subscribe()` on a channel of a [connected client](#connecting-the-client). The promise resolves when the server accepts the subscription and rejects if the channel doesn't exist or its middleware denies access.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

const announcements = socket.channel('announcements')
await socket.connect()
await announcements.subscribe()
```

### Channel properties

During a reconnect, a channel can be `subscribed` without being `active`. Check `active` before sending a message.

::::options

:::option{name="name" dataType="string"}
The full channel name, such as `chat/general`.
:::

:::option{name="subscribed" dataType="boolean"}
Whether the client intends to stay subscribed, including while it reconnects.
:::

:::option{name="active" dataType="boolean"}
Whether the server has confirmed the subscription on the current connection.
:::

:::option{name="users" dataType="PresenceUser[]"}
The latest list of members in a [presence channel](#presence-channels), or an empty array if no list is available.
:::

:::option{name="count" dataType="number"}
The number of members in that list. Multiple tabs with the same member ID count once.
:::

::::

### Listening for events

Use `listen()` for events the server broadcasts to a channel. Register listeners before subscribing so you don't miss events that arrive as you join. The client infers the payload from the [channel's server events](#defining-channels).

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

const announcements = socket.channel('announcements')
announcements.listen('announcement', ({ title }) => {
  console.log(title)
})

await socket.connect()
await announcements.subscribe()
```

### Removing a listener

If two parts of your page listen for the same event, pass the original callback to `stopListening()` to remove only that listener. Omit the callback to remove all listeners you registered for that event.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

const announcements = socket.channel('announcements')

function updateTitle(data: { title: string }) {
  document.title = data.title
}

announcements.listen('announcement', updateTitle)
await socket.connect()
await announcements.subscribe()

// Remove only this callback.
announcements.stopListening('announcement', updateTitle)

// Remove all callbacks for this event.
announcements.stopListening('announcement')
```

### Leaving a channel

Use `unsubscribe()` to clear the channel's listeners and stop receiving events without closing the connection. Both `subscribe()` and `unsubscribe()` accept a timeout in milliseconds. The default is `5000`.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

const announcements = socket.channel('announcements')
await announcements.unsubscribe({ timeout: 3000 })
```

To also remove the channel from the client's cache, use `leave()` instead. Pass the full name, such as `chat/general`, rather than the pattern.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

await socket.leave('chat/general')
```

## Messages

Once you've subscribed to a channel, you can send a message to a server handler or forward an event to the other subscribers. Choose the method based on who should receive the message and whether you need a response.

| Method | Recipient | Return value |
| --- | --- | --- |
| `send()` | Server handler | The channel instance |
| `sendWithAck()` | Server handler | A promise for the handler's return value |
| `whisper()` | Other subscribers on the same channel | The channel instance |

### Defining message handlers

Decorate a public channel method with `@onMessage()` to handle a client event. The first argument receives the sending socket and the second receives the payload. Omit the second argument for events that don't carry data.

For example, a client can send a `refresh` event to ask the server to notify every subscriber that a report has changed. The incoming event name and the outgoing [broadcast](#broadcasting-events) name are independent.

```ts title="app/channels/report_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import { onMessage } from '@adonisjs/socket/decorators'

type Events = { 'report:refresh': { reportId: string } }

export default class ReportChannel extends BaseChannel<unknown, Events> {
  static pattern = 'reports/:reportId'

  @onMessage('refresh')
  refresh() {
    this.broadcast('report:refresh', { reportId: this.params.reportId })
  }
}
```

### Sending messages

Use `send()` when you don't need the handler's return value. Wait for `subscribe()` to resolve first. If the channel isn't active, `send()` logs a warning and drops the message.

```ts title="resources/js/reports.ts"
import { socket } from './socket.js'

const report = socket.channel('reports/:reportId', { reportId: 42 })
await socket.connect()
await report.subscribe()
report.send('refresh')
```

### Validating payloads

The generated TypeScript types help you call the client API, but anyone can send data over a WebSocket. Define a [VineJS validator](../basics/validation.md#using-validators-outside-http-requests) to trim the message and reject empty text.

```ts title="app/validators/chat.ts"
import vine from '@vinejs/vine'

export const sendMessageValidator = vine.create({
  text: vine.string().trim().minLength(1),
})
```

Use `InferInput` to derive the client payload from the validator. In this chat channel, `tryValidate()` lets the handler return a readable error to the sender. On success, the handler sends the message to the other subscribers with `broadcastExcept()` and returns it to the sender as an acknowledgement.

```ts title="app/channels/chat_channel.ts"
import type { InferInput } from '@vinejs/vine/types'
import { BaseChannel, SocketResponseError } from '@adonisjs/socket'
import { onMessage } from '@adonisjs/socket/decorators'
import type { AuthenticatedSocket } from '@adonisjs/socket/types'
import { sendMessageValidator } from '#validators/chat'

type Draft = InferInput<typeof sendMessageValidator>
type Message = { id: string; text: string }
type ServerEvents = {
  'chat:message': Message
}

export default class ChatChannel extends BaseChannel<unknown, ServerEvents> {
  static pattern = 'chat/:roomId'

  @onMessage('chat:send')
  async sendMessage(socket: AuthenticatedSocket, payload: Draft) {
    const [error, data] = await sendMessageValidator.tryValidate(payload)
    if (error) {
      throw new SocketResponseError('Enter a message')
    }

    const message = { id: crypto.randomUUID(), text: data.text }
    this.broadcastExcept(socket.id, 'chat:message', message)
    return message
  }
}
```

### Acknowledgements (ACKs)

An **acknowledgement** (ACK) is a reply from the server to the client that sent a message. When you call `sendWithAck()`, the server waits for the `@onMessage` handler to finish and sends its return value back to that client. Other subscribers don't receive the reply.

For example, the [chat handler](#validating-payloads) returns the ID it assigned to a message along with the trimmed text. TypeScript infers both properties from the handler's return type.

```ts title="resources/js/chat.ts"
import { socket } from './socket.js'

const room = socket.channel('chat/:roomId', { roomId: 'general' })
await socket.connect()
await room.subscribe()

const message = await room.sendWithAck('chat:send', { text: 'Hello!' })
console.log(message.id, message.text)
```

An ACK confirms that the handler returned. It doesn't confirm that anyone received a broadcast. If you want the ACK to confirm a database write, await the write before returning from the handler.

### Handling acknowledgement errors

`sendWithAck()` rejects if the channel is inactive, the event is unknown, the handler throws, or the result isn't JSON-serializable. The promise also rejects if the connection closes or the server doesn't reply within five seconds. A timeout alone doesn't tell you whether the server processed the message.

```ts title="resources/js/chat.ts"
import { socket } from './socket.js'

const room = socket.channel('chat/:roomId', { roomId: 'general' })
await socket.connect()
await room.subscribe()

try {
  await room.sendWithAck('chat:send', { text: '   ' })
} catch (error) {
  if (error instanceof Error) {
    console.error(error.message) // Enter a message
  }
}
```

:::warning
Only throw `SocketResponseError` for messages you want clients to see. The server logs unexpected errors from middleware, join hooks, and message handlers and sends a generic error to the client.
:::

### Whispers

A **whisper** is an event the server forwards to the other subscribers of a channel without calling a message handler. Use `whisper()` for temporary updates such as typing indicators. The sender must be subscribed and doesn't receive its own whisper.

Use `listenForWhisper()` to receive whispers separately from server broadcasts. You supply the payload type because there is no server handler to infer it from. Treat the payload as untrusted input from another client.

```ts title="resources/js/typing.ts"
import { socket } from './socket.js'

const room = socket.channel('chat/:roomId', { roomId: 'general' })
room.listenForWhisper<{ typing: boolean }>('typing', ({ typing }) => {
  console.log(typing ? 'Someone is typing' : 'Stopped typing')
})

await socket.connect()
await room.subscribe()
room.whisper('typing', { typing: true })
```

Call `room.stopListeningForWhisper('typing', handler)` with the original callback to remove one listener, or `room.stopListeningForWhisper('typing')` to remove them all for that event.

## Broadcasting events

Broadcasts originate on the server. You can send an event to everyone, to subscribers of a specific channel, or to all subscribers except one connection.

### Broadcasting from a channel instance

Use `this.broadcast()` to reach every subscriber of the current channel, including the sender. Use `this.broadcastExcept()` to skip a connection, for example when the sender already receives the result through an [ACK](#acknowledgements-acks). Both methods check the event name and payload against the second type argument of `BaseChannel`.

```ts title="app/channels/game_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import { onMessage } from '@adonisjs/socket/decorators'
import type { AuthenticatedSocket } from '@adonisjs/socket/types'

type Events = { 'player:ready': { socketId: string } }

export default class GameChannel extends BaseChannel<unknown, Events> {
  static pattern = 'games/:gameId'

  @onMessage('ready')
  ready(socket: AuthenticatedSocket) {
    const player = { socketId: socket.id }
    this.broadcastExcept(socket.id, 'player:ready', player)
    return player
  }
}
```

### Broadcasting to a channel

Use the Socket service to publish events from a controller or service. Pass the concrete channel name to `to()`. For example, both of a user's open tabs should receive a new inbox notification.

```ts title="app/services/notifications_service.ts"
import socket from '@adonisjs/socket/services/main'

export default class NotificationsService {
  notify(userId: number, text: string) {
    socket.to(`inbox/${userId}`).emit('notification:created', { text })
  }
}
```

### Excluding a connection

If a user marks a notification as read in one tab, you may want to update only their other tabs. Pass the originating connection's `socket.id` to `except()`. The ID identifies a connection, so a second tab belonging to the same user still receives the event.

```ts title="app/services/read_receipts_service.ts"
import socket from '@adonisjs/socket/services/main'

export function notifyOtherTabs(userId: number, notificationId: number, socketId: string) {
  socket.to(`inbox/${userId}`).except(socketId).emit('notification:read', { notificationId })
}
```

To listen for this event with the typed client, add `'notification:read': { notificationId: number }` to the `Events` type in `InboxChannel`.

### Broadcasting to everyone

Use `broadcast()` on the service to reach every connected client, regardless of its channel subscriptions. For example, you can notify everyone about scheduled maintenance.

```ts title="app/services/maintenance_service.ts"
import socket from '@adonisjs/socket/services/main'

export function announceMaintenance(active: boolean) {
  socket.broadcast('maintenance', { active })
}
```

Listen for global events on the client with `socket.on()`. Since the event doesn't belong to a channel, supply its payload type yourself.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

socket.on<{ active: boolean }>('maintenance', ({ active }) => {
  console.log(active ? 'Maintenance scheduled' : 'Maintenance complete')
})

await socket.connect()
```

### Sending to a single connection

Inside a channel handler, call `socket.emit(event, data)` on the socket you receive as the first argument to send an event only to that connection. The browser listens with `socket.on()`, even if the server sends the event from a channel.

Outside a handler, use `getSocket(id)` on the Socket service. It returns `undefined` if the connection has closed or belongs to another server instance. For example, you can send export progress to the tab that requested it without notifying the user's other tabs.

```ts title="app/services/export_progress_service.ts"
import socket from '@adonisjs/socket/services/main'

export function reportProgress(socketId: string, percent: number) {
  const connection = socket.getSocket(socketId)
  connection?.emit('export:progress', { percent })
}
```

To close a connection from the server, call `disconnect()` on the same object. The client receives close code `4000` and doesn't reconnect by default.

```ts title="app/services/connections_service.ts"
import socket from '@adonisjs/socket/services/main'

export function disconnectClient(socketId: string) {
  socket.getSocket(socketId)?.disconnect()
}
```

## Authentication

Socket makes two separate decisions. During the HTTP upgrade, you decide who can open a connection. Each time that connection subscribes to a channel, you decide whether the user can join that particular channel.

### Authenticating connections

If your application uses the [session guard](../auth/session_guard.md), load the session and initialize Auth before calling `authenticateWithAdonisAuth`. This configuration requires a signed-in user for **every connection**, even if a channel has no middleware.

```ts title="config/socket.ts"
import { authenticateWithAdonisAuth, defineConfig } from '@adonisjs/socket'
import type User from '#models/user'

export default defineConfig({
  websocket: {
    middleware: [
      () => import('@adonisjs/session/session_middleware'),
      () => import('@adonisjs/auth/initialize_auth_middleware'),
    ],
    authenticate: authenticateWithAdonisAuth<User>(),
  },
})
```

### Connecting after sign-in

When guests and signed-in users share the same frontend, call `connect()` only after sign-in. Handle the rejection in the page that needs the connection. The browser reports a failed WebSocket connection without exposing the HTTP status, so you can't tell from the error alone whether the session expired or the server is unreachable.

For example, an application that manages retries itself can disable automatic reconnection and let the user retry after signing in again.

```ts title="resources/js/private_socket.ts"
import { Socket } from '@adonisjs/socket/client'
import type { AppSocket } from '../../.adonisjs/client/socket.js'

export const socket = new Socket<AppSocket>({ autoReconnect: false })

export async function connectAfterSignIn() {
  try {
    await socket.connect()
    return true
  } catch {
    return false
  }
}
```

Authentication runs during the upgrade, not on every message. Expiring an HTTP session doesn't close an open socket. If the client reconnects after expiry, the server checks the session again and rejects the upgrade. With automatic reconnection enabled, the client keeps retrying. Call `socket.disconnect()` on sign-out to stop retries and release subscriptions.

### Customizing the authenticated user

The return value of `authenticate` becomes `socket.user`. For example, if your channels only need the user's ID and name, you can keep those two properties instead of the entire model. Return `false` or `null`, or throw an exception, to reject the upgrade with `401 Unauthorized`.

```ts title="config/socket.ts"
import { authenticateWithAdonisAuth, defineConfig } from '@adonisjs/socket'
import type User from '#models/user'

const authenticate = authenticateWithAdonisAuth<User>()

export default defineConfig({
  websocket: {
    middleware: [
      () => import('@adonisjs/session/session_middleware'),
      () => import('@adonisjs/auth/initialize_auth_middleware'),
    ],
    async authenticate(ctx) {
      const user = await authenticate(ctx)
      if (!user) return false

      return { id: user.id, fullName: user.fullName }
    },
  },
})
```

Use `Pick<User, 'id' | 'fullName'>` as the user type in your channels if you choose this approach. The HTTP context is only available during the upgrade. For mutable state that belongs to one connection, use `socket.raw.data`.

## Channel middleware

Channel middleware runs when a client tries to subscribe. Unlike `websocket.middleware`, which runs once during the HTTP upgrade, channel middleware has access to the matched channel parameters and can authorize each subscription separately.

### Middleware context

The first argument to a middleware is a `MiddlewareContext` object. Each middleware in the chain receives the same context for that subscription.

::::options

:::option{name="socket" dataType="AuthenticatedSocket"}
The connection requesting access. Use `socket.getUserOrFail()` to require an authenticated user.
:::

:::option{name="channel" dataType="string"}
The full channel name, such as `inbox/42`.
:::

:::option{name="params" dataType="Record<string, string>"}
The matched [channel parameters](#channel-parameters), such as `{ userId: '42' }`.
:::

:::option{name="presenceData" dataType="Record<string, unknown> | ChannelPresenceData | undefined"}
The data assigned by an earlier middleware, if any.
:::

:::option{name="setPresenceData(data)" dataType="Function"}
Sets the presence data for the subscription acknowledgement. On presence channels, the server replaces it with the member list. Use `getPresenceInfo()` to define an individual member.
:::

::::

### Inline middleware

Suppose each user has a private inbox. A signed-in user can still request someone else's inbox, so compare the requested ID with the authenticated user's ID in channel middleware. Every middleware must call `next()` for the subscription to succeed.

```ts title="app/channels/inbox_channel.ts"
import { BaseChannel, SocketResponseError } from '@adonisjs/socket'
import type { MiddlewareContext } from '@adonisjs/socket/types'
import type User from '#models/user'

async function ownsInbox({ socket, params }: MiddlewareContext<User>, next: () => Promise<void>) {
  if (String(socket.getUserOrFail().id) !== params.userId) {
    throw new SocketResponseError('You cannot open this inbox')
  }

  await next()
}

type Events = { 'notification:created': { text: string } }

export default class InboxChannel extends BaseChannel<User, Events> {
  static pattern = 'inbox/:userId'
  static middlewares = [ownsInbox]
}
```

### Reusing named middleware

If several channels check ownership, move the check to a class. The container resolves it for each subscription, so you can inject dependencies. The third argument to `handle` receives the options you pass when attaching the middleware.

```ts title="app/middleware/socket/owner_middleware.ts"
import { SocketResponseError } from '@adonisjs/socket'
import type { MiddlewareContext } from '@adonisjs/socket/types'
import type User from '#models/user'

export default class OwnerMiddleware {
  async handle(ctx: MiddlewareContext<User>, next: () => Promise<void>, options: { param: string }) {
    if (String(ctx.socket.getUserOrFail().id) !== ctx.params[options.param]) {
      throw new SocketResponseError('Access denied')
    }

    await next()
  }
}
```

Register the class with `defineChannelMiddleware`. Each entry creates a function you can call with the options expected by the middleware.

```ts title="start/socket_middleware.ts"
import { defineChannelMiddleware } from '@adonisjs/socket'

export const middleware = defineChannelMiddleware({
  owner: () => import('#middleware/socket/owner_middleware'),
})
```

Replace the inline `ownsInbox` function with the named middleware. The `param` option tells it which channel parameter to compare with the signed-in user's ID.

```ts title="app/channels/inbox_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import type User from '#models/user'
import { middleware } from '#start/socket_middleware' // [!code ++]

type Events = { 'notification:created': { text: string } }

export default class InboxChannel extends BaseChannel<User, Events> {
  static pattern = 'inbox/:userId'
  static middlewares = [ownsInbox] // [!code --]
  static middlewares = [middleware.owner({ param: 'userId' })] // [!code ++]
}
```

## Presence channels

Presence channels track the people currently subscribed to a channel. A member can have several connections. For example, if someone opens a second tab, both tabs receive broadcasts but the person appears only once in the member list.

### Enabling presence

Set `static options = { presence: true }` and return a stable string ID and public profile data from `getPresenceInfo`. Include only JSON-serializable data that every subscriber may see. The following channel requires [authenticated connections](#authentication) and uses the user's ID to group their tabs.

```ts title="app/channels/lobby_channel.ts"
import { BaseChannel } from '@adonisjs/socket'
import type { AuthenticatedSocket, PresenceInfo } from '@adonisjs/socket/types'
import type User from '#models/user'

export default class LobbyChannel extends BaseChannel<User> {
  static pattern = 'lobby'
  static options = { presence: true }

  getPresenceInfo(socket: AuthenticatedSocket<User>): PresenceInfo {
    const user = socket.getUserOrFail()
    return { id: String(user.id), data: { name: user.fullName } }
  }
}
```

### Listening for membership changes

Use `here()` to receive the full member list when you subscribe and whenever the list changes. Each entry contains `id`, `joinedAt`, and the properties returned in `data`. Use `joining()` and `leaving()` when you only need to know which member joined or left.

```ts title="resources/js/app.ts"
import { socket } from './socket.js'

const lobby = socket.channel('lobby')
lobby
  .here((members) => console.log('Online:', members))
  .joining((member) => console.log('Joined:', member.id))
  .leaving((member) => console.log('Left:', member.id))

await socket.connect()
await lobby.subscribe()
```

### Member lifecycle hooks

Use `onJoin` and `onLeave` to track individual subscriptions. Use `onMemberJoin` and `onMemberLeave` to track people. For example, closing one of two tabs runs `onLeave`, but the user stays online until the last tab closes.

Add the following hooks to `LobbyChannel` to log both types of events. When the same user opens two tabs, the server logs two subscriptions and one member joining.

```ts title="app/channels/lobby_channel.ts"
import { inject } from '@adonisjs/core'
import { Logger } from '@adonisjs/core/logger'
import { BaseChannel } from '@adonisjs/socket'
import type { AuthenticatedSocket, PresenceInfo, PresenceMember } from '@adonisjs/socket/types'
import type User from '#models/user'

@inject()
export default class LobbyChannel extends BaseChannel<User> {
  static pattern = 'lobby'
  static options = { presence: true }

  constructor(private readonly logger: Logger) {
    super()
  }

  getPresenceInfo(socket: AuthenticatedSocket<User>): PresenceInfo {
    const user = socket.getUserOrFail()
    return { id: String(user.id), data: { name: user.fullName } }
  }

  async onJoin(socket: AuthenticatedSocket<User>) {
    this.logger.info({ socketId: socket.id }, 'Subscribed to the lobby')
  }

  async onLeave(socket: AuthenticatedSocket<User>) {
    this.logger.info({ socketId: socket.id }, 'Unsubscribed from the lobby')
  }

  async onMemberJoin(_socket: AuthenticatedSocket<User>, member: PresenceMember) { // [!code ++]
    this.logger.info({ userId: member.id }, 'Member online')
  }

  async onMemberLeave(_socket: AuthenticatedSocket<User>, member: PresenceMember) { // [!code ++]
    this.logger.info({ userId: member.id }, 'Member offline')
  }
}
```

:::note
With multiple servers, member hooks depend on which servers reply in time. Concurrent changes or missing replies can cause repeated or missed hooks. Make the hooks safe to run twice and use your database for access decisions.
:::

## Type safety

Pass `AppSocket` to `new Socket<AppSocket>()` to type-check channel names, parameters, event names, payloads, and acknowledgements. Import it with `import type` so your browser bundle doesn't include server code.

### Generated types

The [Assembler hook](../concepts/assembler_hooks.md) scans `app/channels/**/*_channel.{ts,js}` and generates two files:

- `.adonisjs/server/socket_channels.ts` lists the channel classes the provider loads at runtime.
- `.adonisjs/client/socket.ts` exports `AppSocket` for the browser. It references your classes through the `#channels/*` alias.

Keep the application's `#generated/*` mapping pointed at `./.adonisjs/server/*.js`. In an Inertia application with the [client aliases configured](../frontend/api_client.md#inertia-applications), use `@generated/socket` to import the client types.

```ts title="inertia/socket.ts"
import { Socket } from '@adonisjs/socket/client'
import type { AppSocket } from '@generated/socket'

export const socket = new Socket<AppSocket>()
```

:::warning{title="Missing channels in AppSocket"}
If a channel works at runtime but is missing from `AppSocket`, check the comments in `.adonisjs/client/socket.ts`. The generator reads your source files without running them. Export the channel as the default class, extend `BaseChannel` directly and use string literals for the pattern and event names.

```ts title="app/channels/chat_channel.ts"
static pattern = `chat/${roomParam}` // [!code --]
static pattern = 'chat/:roomId' // [!code ++]
```

Declare handlers as public instance methods. The first argument receives the socket. You can omit the payload or make it optional. Rest parameters and required parameters after the payload cause generation to fail.
:::

### Reusing event types

You can reuse the generated types in your frontend without opening a connection. For example, a message list needs the server event type, while a compose form needs the client event type.

```ts title="resources/js/chat_types.ts"
import type { ChannelBroadcastPayload, ChannelClientEventPayload } from '@adonisjs/socket/client'
import type { AppSocket } from '../../.adonisjs/client/socket.js'

export type Message = ChannelBroadcastPayload<AppSocket, 'chat/:roomId', 'chat:message'>
export type Draft = ChannelClientEventPayload<AppSocket, 'chat/:roomId', 'chat:send'>
```

### Customizing discovery

To keep channels in `app/realtime`, add `"#realtime/*": "./app/realtime/*.js"` to the `imports` in `package.json`. Create a local hook and replace the Socket entry in `hooks.init` in `adonisrc.ts` with `() => import('./hooks/socket.js')`.

```ts title="hooks/socket.ts"
import { generateSocketRegistry } from '@adonisjs/socket/assembler_hook'

export default generateSocketRegistry({
  source: './app/realtime',
  glob: ['**/*_channel.ts'],
  importAlias: '#realtime',
  output: '.adonisjs/client/socket.ts',
})
```

## React integration

Create the hooks once and wrap your components in `SocketProvider`. Pass `owned` to connect on mount and disconnect on unmount. Omit it if another part of your application manages the connection.

Use `useChannel` to send messages and `useChannelEvent` to listen for broadcasts. Components share one subscription until the last consumer unmounts. The following example uses the [chat channel](#validating-payloads). The hook returns `null` until its effect runs, so check `room?.active` before sending.

:::tip
Use `useSocketState()` to track the connection. Let the adapter manage subscriptions. Calling `unsubscribe()` yourself can clear listeners other components registered with `listen()`.
:::

```tsx title="inertia/pages/chat.tsx"
import { useState } from 'react'
import { createSocketHooks } from '@adonisjs/socket/client/react'
import type { AppSocket } from '@generated/socket'
import { socket } from '../socket.js'

const { SocketProvider, useChannel, useChannelEvent } = createSocketHooks<AppSocket>()

function LatestMessage() {
  const room = useChannel('chat/:roomId', { roomId: 'general' })
  const [text, setText] = useState('Waiting for a message')
  useChannelEvent('chat/:roomId', { roomId: 'general' }, 'chat:message', (message) => {
    setText(message.text)
  })

  function greet() {
    if (room?.active) room.send('chat:send', { text: 'Hello!' })
  }

  return (
    <>
      <p>{text}</p>
      <button onClick={greet}>Say hello</button>
    </>
  )
}

export default function Chat() {
  return (
    <SocketProvider socket={socket} owned>
      <LatestMessage />
    </SocketProvider>
  )
}
```

## Vue integration

Export the composables from a shared module so the provider and its descendants use the same injection key. Components that use the same channel share a subscription until the last consumer unmounts.

```ts title="inertia/composables/socket.ts"
import { createSocketComposables } from '@adonisjs/socket/client/vue'
import type { AppSocket } from '@generated/socket'

export const { provideSocket, useChannel, useChannelEvent } = createSocketComposables<AppSocket>()
```

Provide the [shared socket](#generated-types) in the Inertia page. Pass `owned: true` to connect on mount and disconnect on unmount. Omit it if another part of your application manages the connection.

```vue title="inertia/pages/chat.vue"
<script setup lang="ts">
import { socket } from '../socket.js'
import { provideSocket } from '../composables/socket.js'
import LatestMessage from '../components/latest_message.vue'

provideSocket(socket, { owned: true })
</script>

<template>
  <LatestMessage />
</template>
```

In a descendant component, use `useChannel` to send messages and `useChannelEvent` to listen for broadcasts. The following example uses the [chat channel](#validating-payloads). The channel is a shallow ref whose value can be `null`. Check `room.value?.active` before sending.

```vue title="inertia/components/latest_message.vue"
<script setup lang="ts">
import { ref } from 'vue'
import { useChannel, useChannelEvent } from '../composables/socket.js'

const room = useChannel('chat/:roomId', { roomId: 'general' })
const text = ref('Waiting for a message')
useChannelEvent('chat/:roomId', { roomId: 'general' }, 'chat:message', (message) => {
  text.value = message.text
})

function greet() {
  if (room.value?.active) room.value.send('chat:send', { text: 'Hello!' })
}
</script>

<template>
  <p>{{ text }}</p>
  <button @click="greet">Say hello</button>
</template>
```

:::tip
Use `useSocketState()` to access the reactive `state` and `connected` values. Let the adapter manage subscriptions. Channels held by a React or Vue component survive `disconnect()` and resubscribe on the next connection.
:::

## Testing

Use `socket.fake()` to capture outgoing events without opening WebSocket connections or publishing to a transport. The `using` declaration restores the service when the test finishes. Alternatively, call `socket.restore()` in a teardown hook.

To inspect the events yourself, read `fake.emissions`. It returns a copy of the recorded list. Call `fake.clear()` to empty the list between assertions without restoring the real service.

### Asserting channel events

Use `assertEmittedTo` to check the destination, event name, and payload. In this test of the [notifications service](#broadcasting-to-a-channel), `assertCount(1)` also catches an accidental second broadcast to another inbox.

```ts title="tests/unit/notifications.spec.ts"
import { test } from '@japa/runner'
import socket from '@adonisjs/socket/services/main'
import NotificationsService from '#services/notifications_service'

test('sends a notification only to the intended inbox', () => {
  using fake = socket.fake()
  const notifications = new NotificationsService()

  notifications.notify(42, 'Your export is ready')

  fake.assertEmittedTo('inbox/42', 'notification:created', {
    data: { text: 'Your export is ready' },
  })
  fake.assertCount(1)
})
```

### Asserting global broadcasts

Use `assertBroadcasted` for events sent to everyone, such as a [maintenance announcement](#broadcasting-to-everyone). To rule out a specific event, use `assertNotBroadcasted` for global events or `assertNotEmittedTo` for channel events.

```ts title="tests/unit/maintenance.spec.ts"
import { test } from '@japa/runner'
import socket from '@adonisjs/socket/services/main'
import { announceMaintenance } from '#services/maintenance_service'

test('announces maintenance to all connected clients', () => {
  using fake = socket.fake()

  announceMaintenance(true)

  fake.assertBroadcasted('maintenance', { data: { active: true } })
})
```

:::note
Keep the provider registered in the `test` environment. If `node ace test` logs `HTTP server not available; socket server was not started`, you can ignore the warning for tests that use the fake. They don't need a running WebSocket server.
:::

## Multi-instance synchronization

By default, a broadcast reaches only clients connected to the current process. If two users in `chat/general` connect to different processes, they won't see each other's messages. Configure a shared transport to forward broadcasts and collect presence information across instances.

Install `@boringnode/bus` directly because your configuration imports the transport. For Redis, install `ioredis` as well.

```sh
npm install @boringnode/bus@^0.10.0 ioredis
```

Add `transport` alongside `websocket` in `config/socket.ts`. Use the same Redis server and bus channel on every instance in the deployment. The bus channel is independent of the channels your users join.

```ts title="config/socket.ts"
import { redis } from '@boringnode/bus/transports/redis'
import { defineConfig } from '@adonisjs/socket'

export default defineConfig({
  transport: {
    driver: redis({ host: '127.0.0.1', port: 6379 }),
    channel: 'socket::broadcast',
    presenceTimeout: '100ms',
    retryQueue: { maxSize: 1000 },
  },
})
```

::::options

:::option{name="driver" dataType="TransportFactory"}
The transport used to exchange events between instances. Use the same driver on every instance.
:::

:::option{name="channel" dataType="string"}
The bus channel for this deployment. Defaults to `socket::broadcast`. Use different names if staging and production share a Redis server.
:::

:::option{name="presenceTimeout" dataType="Duration"}
How long to wait for other instances to report their members. Defaults to `100ms`.
:::

:::option{name="retryQueue" dataType="object"}
Failed publications enter an in-memory queue. By default, it removes duplicates and drops the oldest entry when it reaches `1000` entries. Use `maxSize` to change the limit, `removeDuplicates: false` to keep duplicates, or `enabled: false` to disable retries. Set `retryInterval` to retry periodically in addition to retrying when the transport reconnects.
:::

::::

:::note{title="Choosing a presence timeout"}
A presence subscription collects one snapshot before the join hooks and another afterwards. Allow time for both snapshots and your hooks within the client's subscription timeout. For example, two 2.5-second waits would consume the entire default 5-second budget before your hooks run.
:::

### Recovering missed messages

The server delivers broadcasts locally without waiting for remote delivery. Redis Pub/Sub only delivers to instances subscribed at publish time. After an outage, an instance can miss a retried event or receive it after newer events. If users must recover missed messages, persist them before broadcasting and give clients a way to fetch them again.

## Health checks

Register `SocketHealthCheck` with your [readiness checks](./health_checks.md). It reports local connection and channel counts and fails while the service is starting, stopping, stopped, or failed. Monitor Redis and remote delivery separately.

```ts title="start/health.ts"
import { HealthChecks } from '@adonisjs/core/health'
import { SocketHealthCheck } from '@adonisjs/socket/health_check'
import socket from '@adonisjs/socket/services/main'

export const healthChecks = new HealthChecks().register([
  new SocketHealthCheck(socket),
])
```

## OpenTelemetry

If you already use [OpenTelemetry](./opentelemetry.md), add `new SocketInstrumentation()` to your SDK's instrumentations. For standalone registration, load the following module during startup.

```ts title="start/instrumentation.ts"
import { registerInstrumentations } from '@opentelemetry/instrumentation'
import { SocketInstrumentation } from '@adonisjs/socket/otel'

export const unregister = registerInstrumentations({
  instrumentations: [new SocketInstrumentation()],
})
```

Socket creates spans for connections, disconnections, subscriptions, unsubscriptions, incoming channel messages, and broadcasts. Its metrics count active connections and subscriptions, received messages, broadcasts, and local deliveries. A local delivery records a write to a WebSocket, so use an application-level receipt if you need to know that a user saw a message.

## Production considerations

### Browser origins

If your frontend runs on a different origin, specify the origins you trust. Add `origin` to your existing `websocket` configuration so you keep any authentication middleware you've registered.

```ts title="config/socket.ts"
import { defineConfig } from '@adonisjs/socket'

export default defineConfig({
  websocket: {
    path: '/socket',
    origin: ['https://app.example.com', 'https://admin.example.com'], // [!code ++]
    pingInterval: '25s',
    pingTimeout: '5s',
  },
})
```

AdonisJS CORS middleware doesn't authorize WebSocket upgrades. Socket checks `Origin` before running upgrade middleware and authentication. A custom `origin` policy replaces the same-origin default, so include your own origin if it should still be allowed.

You can supply a boolean, a string, an array of strings, or a function that receives `(origin, httpContext)` and returns one of those values. `true` and `'*'` allow all origins. String matches are case-sensitive. If you use a comma-separated string, omit spaces between entries.

Clients without an `Origin` header can still connect. Use authentication to identify the user and restrict browser origins when you use cookies.

### Resource limits

The following `websocket` options limit work per connection. Set a total connection limit at your reverse proxy, since Socket doesn't impose one.

::::options

:::option{name="maxPayload" dataType="number"}
Maximum incoming message size in bytes. Defaults to 1 MiB.
:::

:::option{name="maxQueuedMessages" dataType="number"}
Maximum pending messages per socket, excluding pings. Defaults to `100`.
:::

:::option{name="maxMessagesPerInterval" dataType="number"}
Maximum messages per socket during `messageRateInterval`. Defaults to `1000`.
:::

:::option{name="messageRateInterval" dataType="Duration"}
Time window for the message limit. Defaults to `1s`.
:::

:::option{name="maxSubscriptionsPerSocket" dataType="number"}
Maximum active subscriptions on one connection. Defaults to `100`.
:::

:::option{name="maxChannelNameLength" dataType="number"}
Maximum length of a channel name. Defaults to `255`.
:::

:::option{name="maxBufferedAmount" dataType="number"}
Maximum outgoing data buffered for a slow client, in bytes. Socket disconnects clients that exceed this limit. Defaults to 16 MiB.
:::

:::option{name="maxOutboundPayload" dataType="number"}
Maximum serialized outgoing message size in bytes. Defaults to 1 MiB. Socket logs and drops oversized broadcasts. An oversized reply fails with `Response too big`. If the reply was for a subscription, Socket rolls back the subscription.
:::

:::option{name="shutdownTimeout" dataType="Duration"}
Time to wait for pending handlers and hooks during shutdown. Defaults to `5s`.
:::

::::

### Reverse proxies and shutdown

Route the configured path to the same HTTP listener as your AdonisJS application. Serve `wss://` publicly and forward HTTP/1.1 upgrades with the `Upgrade` and `Connection: upgrade` headers. Preserve the public `Host` and replace `X-Forwarded-Proto` with the trusted public protocol. If your proxy rewrites the host, set `websocket.origin` explicitly.

Set the proxy's idle timeout above the heartbeat interval. An upgraded connection stays on its original instance. A reconnect can go to another instance, so sticky sessions aren't necessary and don't replace a transport.

Before a rolling restart, stop routing new connections to the instance. During termination, the server stops accepting upgrades and closes connections before draining HTTP requests. Allow time for leave hooks to finish and for the transport to close.
