import interop.BlobsBlob
import interop.Everything
import interop.Guest
import interop.GuestBlobsHandlers
import interop.GuestBlobsIndexHandlers
import interop.GuestHandlers
import interop.Left
import interop.Mode
import interop.Node
import interop.Point
import interop.Right
import interop.Shape
import interop.Value
import kotlin.system.exitProcess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import to.holepunch.bare.rpc.IncomingEvent
import to.holepunch.bare.rpc.IncomingRequest
import to.holepunch.bare.rpc.Transport

private val sample =
  Everything(
    bool = true,
    uint = 300uL,
    uint8 = 255u,
    uint16 = 65535u,
    uint32 = 4294967295u,
    uint64 = 9007199254740991uL,
    int = -300,
    int8 = -128,
    int16 = -32768,
    int32 = -2147483648,
    int64 = -4503599627370496,
    float32 = 1.5f,
    float64 = -0.25,
    string = "hello",
    buffer = byteArrayOf(0, 1, -1),
    json = "{\"a\":[1,2]}",
    mode = Mode.TEXT_PLAIN,
    points = listOf(Point(x = 1, y = -1)),
    labels = mapOf("a" to "b"),
    shapes =
      listOf(
        Shape.Circle(radius = 2.0),
        Shape.Rect(width = 3uL, height = 4uL),
        Shape.Group(`object` = Shape.None),
        Shape.None,
      ),
    values =
      listOf(
        Value.String("s"),
        Value.Uint(1uL),
        Value.Bool(false),
        Value.Point(Point(x = 0, y = 0)),
        Value.Array(listOf(Value.Buffer(byteArrayOf(1)))),
      ),
    tree =
      Node(
        value = 1uL,
        next = Node(value = 2uL, children = listOf()),
        children = listOf(Node(value = 3uL, children = listOf())),
      ),
    left = Left(right = Right(left = Left())),
    self = true,
  )

private class Failure(message: String) : Exception(message)

private fun expect(condition: Boolean, what: String) {
  if (!condition) throw Failure("Unexpected result of $what")
}

private val none = byteArrayOf()

private fun Value.plain(): Any =
  when (this) {
    is Value.Buffer -> value.toList()
    is Value.Array -> value.map { it.plain() }
    else -> this
  }

// Data classes compare buffers by identity, so the buffers are compared as lists instead.
private fun Everything.plain(): List<Any> =
  listOf(copy(buffer = none, values = listOf()), buffer.toList(), values.map { it.plain() })

private suspend fun check(guest: Guest) {
  expect(guest.hostEcho(sample).plain() == sample.plain(), "hostEcho")
  expect(guest.hostCount(3uL).toList() == listOf(0uL, 1uL, 2uL), "hostCount")
  expect(guest.hostSum(flowOf(1L, -2L, 3L)) == 2L, "hostSum")
  expect(guest.hostShout(flowOf("a", "b")).toList() == listOf("A", "B"), "hostShout")
  expect(Mode.entries.map { it.value } == listOf("auto", "GET", "text/plain", "1080p", "self", "lone\uD800"), "Mode")

  expect(guest.blobs.put(BlobsBlob(data = byteArrayOf(1, 2))) == 2uL, "blobs.put")
  expect(guest.blobs.index.get() == listOf("a"), "blobs.index.get")

  guest.hostNote(7uL)
}

private val input: Flow<ByteArray> =
  flow {
      val buffer = ByteArray(65536)

      while (true) {
        val read = System.`in`.read(buffer)
        if (read < 0) break
        emit(buffer.copyOf(read))
      }
    }
    .flowOn(Dispatchers.IO)

public fun main(): Unit = runBlocking {
  coroutineScope {
    val notes = mutableListOf<String>()
    val lock = Mutex()

    val transport =
      Transport(
        input,
        { data ->
          System.out.write(data)
          System.out.flush()
        },
        {},
      )

    val guest = Guest(transport, this)

    guest.handle(
      object : GuestHandlers {
        override suspend fun count(data: ULong, request: IncomingRequest): Flow<ULong> = flow {
          for (i in 0uL until data) emit(i)
        }

        override suspend fun default(request: IncomingRequest): List<String> =
          lock.withLock { notes.sorted() }

        override suspend fun echo(data: Everything, request: IncomingRequest): Everything = data

        override suspend fun fail(request: IncomingRequest): Unit = throw Failure("Nope")

        override suspend fun mode(data: Mode, request: IncomingRequest): Mode = data

        override suspend fun note(data: String, event: IncomingEvent) {
          lock.withLock { notes.add(data) }
        }

        override suspend fun ping(event: IncomingEvent) {
          lock.withLock { notes.add("ping") }
        }

        override suspend fun run(request: IncomingRequest) {
          check(guest)
        }

        override suspend fun shout(values: Flow<String>, request: IncomingRequest): Flow<String> =
          values.map { it.uppercase() }

        override suspend fun sum(values: Flow<Long>, request: IncomingRequest): Long {
          var sum = 0L
          values.collect { sum += it }
          return sum
        }

        override suspend fun swap(request: IncomingRequest) {
          guest.blobs.handle(
            object : GuestBlobsHandlers {
              override suspend fun size(request: IncomingRequest): ULong = 2uL
            }
          )
        }

        override val blobs =
          object : GuestBlobsHandlers {
            override suspend fun size(request: IncomingRequest): ULong = 1uL

            override suspend fun changed(data: String, event: IncomingEvent) {
              lock.withLock { notes.add("changed $data") }
            }

            override val index =
              object : GuestBlobsIndexHandlers {
                override suspend fun count(request: IncomingRequest): ULong = 1uL
              }
          }
      }
    )

    guest.rpc.wait()
  }

  exitProcess(0)
}
