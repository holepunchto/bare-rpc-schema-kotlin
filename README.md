# bare-rpc-schema-kotlin

Kotlin code generation for <https://github.com/holepunchto/bare-rpc-schema>. It turns a schema into a Kotlin source file with a type for each type of the schema and a class for each role, built on <https://github.com/holepunchto/bare-rpc-kotlin> and <https://github.com/holepunchto/compact-encoding-kotlin>.

```
npm i bare-rpc-schema-kotlin
```

## Usage

```js
const fs = require('fs')
const Schema = require('bare-rpc-schema')
const generate = require('bare-rpc-schema-kotlin')

const schema = new Schema({ roles: ['host', 'bundle'] })

schema.struct('point', [
  { name: 'x', type: 'int' },
  { name: 'y', type: 'int' }
])

schema.request('move', { server: 'bundle', request: 'point', response: 'point' })
schema.request('watch', { server: 'bundle', request: 'point', response: { stream: 'point' } })
schema.event('log', { server: 'host', data: 'string' })

const { source, dependencies } = generate(schema, { package: 'com.example.rpc' })

fs.writeFileSync('src/main/kotlin/Schema.kt', source)
```

`generate(schema, opts)` returns the Kotlin `source`, and the libraries it uses as `dependencies`. These map the Maven coordinates of each library to the range of versions that the source works with, such as `v0.6.+`. The libraries are published on JitPack, so the build must list `https://jitpack.io` as a repository.

`opts.package` is the package of the source, and is required. `opts.roles` lists the roles to declare a class for, and defaults to both roles of the schema. Leave out a role that the Kotlin side never plays.

The source uses `kotlinx-coroutines` and compiles in explicit API mode. It is tested with Kotlin 2.4.

`generate.className(role)` returns the name of the class that the source declares for `role`. Its handlers are of the interface named `<className>Handlers`. It also returns the name of the class of a type, such as `BlobsBlob` for `blobs/blob`.

## Roles

Each role becomes a class that runs one side of a session over a `Transport` of `bare-rpc-kotlin`. It has a method for each command that the role sends, and takes handlers for each command that the role serves:

```kotlin
val host = Host(transport, scope)

val moved = host.move(Point(x = 1, y = 2))

host.watch(Point(x = 0, y = 0)).collect { println(it) }
```

```kotlin
val bundle =
  Bundle(
    transport,
    scope,
    object : BundleHandlers {
      override suspend fun move(data: Point, request: IncomingRequest): Point =
        data.copy(x = data.x + 1)

      override suspend fun watch(data: Point, request: IncomingRequest): Flow<Point> =
        flowOf(data)
    },
  )
```

The constructor takes the transport, the scope, the handlers, `maxFrameSize` and `maxBufferedBytes`, and starts the session. All but the handlers are passed on to `Rpc`. The `rpc` property is that `Rpc`, to close the session or wait for it to end.

`handle(handlers)` replaces the handlers, and keeps those of namespaces that `handlers` leaves out, as described under [Namespaces](#namespaces).

The handlers are an interface with a function for each command that the role serves. Each has a default, so a handler can be left out. The default of a request rejects it with the code `UNKNOWN_COMMAND`, and the default of an event does nothing.

A handler gets the data of the command, if any, and then the `IncomingRequest` or `IncomingEvent`. A handler of a request returns the data of the reply. An exception thrown by a handler of a request rejects the request with its message, and with its code if it is a `RemoteException`. An exception thrown by a handler of an event fails the session.

## Namespaces

Each namespace of a role becomes an inner class of the role, with a property of the same name in camel case. It has a method for each command within it that the role sends, a `handle(handlers)` of its own, a property for each namespace within it, and `rpc`. A namespace `blobs/index` of the role `host` is the class `Host.Blobs.Index`, and is reached as `host.blobs.index`:

```kotlin
val host = Host(transport, scope)

host.blobs.put(BlobsBlob(data = bytes))
host.blobs.index.get()
```

The handlers of a namespace are an interface named after the role and the namespace, such as `HostBlobsIndexHandlers`. The handlers of a role or namespace have a property for each namespace within it, which is `null` by default:

```kotlin
val host =
  Host(
    transport,
    scope,
    object : HostHandlers {
      override val blobs =
        object : HostBlobsHandlers {
          override suspend fun changed(data: String, event: IncomingEvent) {
            println(data)
          }
        }
    },
  )
```

`handle(handlers)` replaces the handlers of the commands of its own role or namespace, and of each namespace within it whose property is not `null`. It keeps the handlers of the others. A module can therefore be given `host.blobs` to handle its own commands without touching the others. The handlers are replaced at once, so a command never runs with those of one namespace replaced and those of another not yet, and calls of `handle()` from several threads never undo each other. The generated code uses `AtomicReference` from `kotlin.concurrent.atomics` for this, which Kotlin 2.4 still marks as experimental, so it opts in to `ExperimentalAtomicApi`.

Types are not nested. The namespaces become words of their names, so the type `blobs/blob` is the class `BlobsBlob`.

## Commands

The method of a command and its handler take these forms, by what the command sends and gets back:

| Command          | Method takes | Method returns | Handler takes | Handler returns |
| ---------------- | ------------ | -------------- | ------------- | --------------- |
| Request          | `data`       | `R`            | `T`           | `R`             |
| Streamed request | `values`     | `R`            | `Flow<T>`     | `R`             |
| Streamed reply   | `data`       | `Flow<R>`      | `T`           | `Flow<R>`       |
| Both streamed    | `values`     | `Flow<R>`      | `Flow<T>`     | `Flow<R>`       |
| Event            | `data`       | `Unit`         | `T`           | `Unit`          |

`values` is a `Flow<T>`. Handlers also get the `IncomingRequest` or `IncomingEvent` last. A command without data leaves out its parameter, and a request without a reply returns `Unit`. Every handler is a `suspend` function, as is every method except those that return a `Flow`. Such a method sends a new request each time the flow is collected.

A stream is sent by collecting the flow given, as the peer reads it. An exception thrown by the flow ends the stream with the error.

## Types

| Schema               | Kotlin                           |
| -------------------- | -------------------------------- |
| `bool`               | `Boolean`                        |
| `uint`, `int`        | `ULong`, `Long`                  |
| `uint8` to `uint64`  | `UByte` to `ULong`               |
| `int8` to `int64`    | `Byte` to `Long`                 |
| `float32`, `float64` | `Float`, `Double`                |
| `string`             | `String`                         |
| `buffer`             | `ByteArray`                      |
| `json`               | `String`                         |
| `{ array: T }`       | `List<T>`                        |
| `{ record: T }`      | `Map<String, T>`                 |
| `{ optional: T }`    | `T?`                             |
| Struct               | `data class`                     |
| Enum                 | `enum class`                     |
| Variant              | `sealed interface` of its branch |
| Union                | `sealed interface` of its types  |

`json` is the JSON text, which the peer reads as a JSON value where its language has one.

A struct has a property for each field, named as the field. Optional fields default to `null`. Data classes compare `ByteArray` properties by identity, so two structs with equal buffers are not equal.

An enum has a constant for each value, with the value as its `value` property. Constants are named after the value: its letters and digits, in upper snake case, such as `TEXT_PLAIN` for `text/plain` and `_1080P` for `1080p`.

A variant has a nested class for each branch, with the fields of the branch as its properties, and drops its tag. A branch without fields is a `data object`. Classes are named after the value of their branch, in Pascal case, such as `TextPlain` for `text/plain`.

A union has a nested class for each of its types, with a `value` property. A named type gives the class its name, such as `Point`, a primitive its name, such as `String` or `Uint8`, and arrays and records the classes `Array` and `Record`. These may hide the types of the same names inside the union, so the source refers to every type by its full name.

Names that are Kotlin keywords are escaped with backticks.

## Errors

`generate()` throws a `TypeError` when `opts.package` is not a valid package name, or a role of `opts.roles` is not a role of the schema.

It throws a `SchemaError` from `bare-rpc-schema` when the schema cannot be expressed in Kotlin:

- `RESERVED_NAME`: A command or namespace is named `rpc`, `handle`, `equals`, `hashCode` or `toString` in Kotlin, or a field is named `_`.
- `DUPLICATE_NAME`: Two types, roles or handlers have the same name in Kotlin, such as a role `bundle` and a type `bundle-handlers`, or the types `blobs-blob` and `blobs/blob`. Or a namespace has the same method on the JVM as a command next to it, such as `getBlobs()` for the namespace `blobs` and a command `get-blobs` that takes no data and returns a `Flow`. Or two values of an enum, branches of a variant or types of a union have the same name, such as `a-b` and `a_b`, or the name of the enum, variant or union itself.
- `INVALID_NAME`: A value of an enum or branch of a variant has no letters or digits.

## Tests

The tests build a Gradle project with the generated source and run it against the JavaScript generator of `bare-rpc-schema`, so they need Java 17 or later. The first run fetches Gradle and the Kotlin dependencies.

## License

Apache-2.0
