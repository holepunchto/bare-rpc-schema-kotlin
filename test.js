const test = require('brittle')
const fs = require('fs')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { Duplex } = require('bare-stream')
const Schema = require('bare-rpc-schema')
const javascript = require('bare-rpc-schema/javascript')
const generate = require('.')
const schema = require('./test/fixtures/schema')

const sample = {
  bool: true,
  uint: 300,
  uint8: 255,
  uint16: 65535,
  uint32: 4294967295,
  uint64: 2 ** 53 - 1,
  int: -300,
  int8: -128,
  int16: -32768,
  int32: -2147483648,
  int64: -(2 ** 52),
  float32: 1.5,
  float64: -0.25,
  string: 'hello',
  buffer: Buffer.from([0, 1, 255]),
  json: { a: [1, 2] },
  mode: 'text/plain',
  points: [{ x: 1, y: -1 }],
  labels: Object.assign(Object.create(null), { a: 'b' }),
  note: null,
  shapes: [
    { type: 'circle', radius: 2 },
    { type: 'rect', width: 3, height: 4 },
    { type: 'group', object: { type: 'none' } },
    { type: 'none' }
  ],
  values: ['s', 1, false, { x: 0, y: 0 }, [Buffer.from([1])]],
  tree: {
    value: 1,
    next: { value: 2, next: null, children: [] },
    children: [{ value: 3, next: null, children: [] }]
  },
  left: { right: { left: { right: null } } },
  self: true
}

test('values round-trip through Kotlin', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.alike(await host.echo(sample), sample)
})

test('streams in both directions', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  const counted = []
  for await (const n of host.count(3)) counted.push(n)
  t.alike(counted, [0, 1, 2])

  t.is(await host.sum([1, -2, 3]), 2)

  const shouted = []
  for await (const value of host.shout(['a', 'b'])) shouted.push(value)
  t.alike(shouted, ['A', 'B'])
})

test('errors of handlers reach the caller', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  await t.exception(host.fail(), /Nope/)
})

test('values that cannot be decoded reject the request', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.is(await host.mode('1080p'), '1080p')

  const { id } = schema.toJSON().commands.find((command) => command.name === 'mode')
  const request = host.rpc.request(id)

  request.send(Buffer.from([100]))

  await t.exception(request.reply(), /Invalid value 100 of enum 'mode'/)
})

test('events reach their handlers', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  host.note('hello')
  host.in()
  host.ping()
  host.blobs.changed('blob')

  let notes = []
  while (notes.length < 3) notes = await host.default()

  t.alike(notes, ['changed blob', 'hello', 'ping'])
})

test('replacing the handlers of a namespace keeps the others', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.is(await host.blobs.size(), 1)

  await host.swap()

  t.is(await host.blobs.size(), 2)
  t.is(await host.blobs.index.count(), 1)
  t.is(await host.mode('auto'), 'auto')
})

test('Kotlin calls JavaScript', { timeout: 600000 }, async (t) => {
  const notes = []

  const { host } = start(t, {
    hostEcho: (value) => value,
    async *hostCount(n) {
      for (let i = 0; i < n; i++) yield i
    },
    async hostSum(values) {
      let sum = 0
      for await (const value of values) sum += value
      return sum
    },
    async *hostShout(values) {
      for await (const value of values) yield value.toUpperCase()
    },
    hostNote: (n) => notes.push(n),
    blobs: {
      put: (blob) => blob.data.length,
      index: { get: () => ['a'] }
    }
  })

  await host.run()

  t.alike(notes, [7])
})

test('names that clash in Kotlin', (t) => {
  t.exception(() => example(build((s) => s.struct('bundle-handlers', fields))), /DUPLICATE_NAME/)
  t.exception(() => example(build((s) => s.enum('mode', ['a-b', 'a_b']))), /DUPLICATE_NAME/)
  t.exception(() => example(build((s) => s.enum('mode', ['+']))), /INVALID_NAME/)
  t.exception(
    () =>
      example(build((s) => s.variant('shape', { tag: 'type', branches: [{ value: 'shape' }] }))),
    /DUPLICATE_NAME/
  )
  t.exception(
    () => example(build((s) => s.struct('point', [{ name: '_', type: 'uint' }]))),
    /RESERVED_NAME/
  )
  t.exception(() => example(build((s) => s.request('rpc', { server: 'bundle' }))), /RESERVED_NAME/)
  t.exception(
    () => example(build((s) => s.request('to-string', { server: 'bundle' }))),
    /RESERVED_NAME/
  )
  t.exception(
    () =>
      example(
        build((s) => {
          s.struct('blobs-blob', fields)
          s.use('blobs', (blobs) => blobs.struct('blob', fields))
        })
      ),
    /DUPLICATE_NAME/
  )
  t.exception(
    () =>
      example(
        build((s) => {
          s.struct('bundle-blobs-handlers', fields)
          s.use('blobs', (blobs) => blobs.request('put', { server: 'bundle' }))
        })
      ),
    /DUPLICATE_NAME/
  )
  t.exception(
    () => example(build((s) => s.use('rpc', (rpc) => rpc.request('put', { server: 'bundle' })))),
    /RESERVED_NAME/
  )
  t.exception(
    () =>
      example(
        build((s) => {
          s.request('get-blobs', { server: 'bundle', response: { stream: 'uint' } })
          s.use('blobs', (blobs) => blobs.request('put', { server: 'bundle' }))
        })
      ),
    /DUPLICATE_NAME/
  )
})

test('only the roles given are declared', (t) => {
  const { source } = example(
    build((s) => s.struct('bundle-handlers', fields)),
    {
      roles: ['host']
    }
  )

  t.ok(source.includes('public class Host('))
  t.absent(source.includes('public class Bundle('))
  t.exception.all(() => example(build(), { roles: ['guest'] }), /Unknown role 'guest'/)
})

test('the package must be given, and valid', (t) => {
  t.exception.all(() => generate(build()), /Invalid package 'undefined'/)
  t.exception.all(() => generate(build(), { package: 'com.example-app' }), /Invalid package/)
})

const fields = [{ name: 'x', type: 'uint' }]

function example(schema, opts = {}) {
  return generate(schema, { package: 'com.example', ...opts })
}

function build(define = () => {}) {
  const schema = new Schema({ roles: ['host', 'bundle'] })
  define(schema)
  return schema
}

const fixture = path.join(__dirname, 'test', 'fixtures', 'interop')

let classpath = null

// The fixture is built once, as building it the first time fetches and compiles its dependencies.
function buildFixture() {
  if (classpath) return classpath

  const { source, dependencies } = generate(schema, { package: 'interop' })

  const implementations = Object.entries(dependencies).map(
    ([name, version]) => `  implementation(${JSON.stringify(`${name}:${version}`)})`
  )

  fs.writeFileSync(
    path.join(fixture, 'build.gradle.kts'),
    `\
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
  kotlin("jvm") version "2.4.20"
  application
}

repositories {
  mavenCentral()
  maven("https://jitpack.io")
}

dependencies {
${implementations.join('\n')}
}

java { targetCompatibility = JavaVersion.VERSION_17 }

kotlin {
  explicitApi()
  compilerOptions {
    allWarningsAsErrors = true
    jvmTarget = JvmTarget.JVM_17
  }
}

application { mainClass = "MainKt" }
`
  )

  fs.writeFileSync(path.join(fixture, 'src', 'main', 'kotlin', 'Schema.kt'), source)

  // Node only runs a batch file through a shell.
  const result =
    process.platform === 'win32'
      ? spawnSync('gradlew.bat', ['installDist', '--quiet'], {
          cwd: fixture,
          encoding: 'utf8',
          shell: true
        })
      : spawnSync(path.join(fixture, 'gradlew'), ['installDist', '--quiet'], {
          cwd: fixture,
          encoding: 'utf8'
        })

  if (result.error) throw result.error

  if (result.status !== 0) {
    throw new Error('Building the fixture failed\n' + result.stdout + result.stderr)
  }

  classpath = path.join(fixture, 'build', 'install', 'interop', 'lib', '*')

  return classpath
}

function start(t, handlers = null) {
  // Java is run directly, rather than through the launcher script, which is a batch file on
  // Windows that Node can only run through a shell, and then cannot stop.
  const child = spawn('java', ['-cp', buildFixture(), 'MainKt'], {
    stdio: ['pipe', 'pipe', 'inherit']
  })

  const stream = new Duplex({
    write(data, encoding, cb) {
      child.stdin.write(data, cb)
    },
    final(cb) {
      child.stdin.end(cb)
    }
  })

  child.stdout.on('data', (data) => stream.push(data))
  child.stdout.on('end', () => stream.push(null))

  t.teardown(() => {
    child.kill()
    stream.destroy()
  })

  const { Host } = load(schema)

  return { host: new Host(stream, handlers) }
}

function load(schema) {
  const { source } = javascript(schema)
  const module = { exports: {} }

  new Function('require', 'module', 'exports', source)(require, module, module.exports)

  return module.exports
}
