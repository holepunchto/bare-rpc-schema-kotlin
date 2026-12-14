import Schema from 'bare-rpc-schema'

interface GenerateOptions {
  /** The Kotlin package of the source, such as `com.example.rpc`. */
  package: string
  /** The roles to declare a class for. Defaults to both roles of the schema. */
  roles?: string[]
}

interface Generated {
  /** The Kotlin source file. */
  source: string
  /** The Maven coordinates of the libraries the source uses, mapped to their version ranges. */
  dependencies: Record<string, string>
}

/**
 * Generate a Kotlin source file with a class for each role of the schema.
 * @param schema - The schema to generate the source of.
 * @param opts - The options of the generation.
 * @throws A `TypeError` if `opts.package` is not a valid package name, or a role of `opts.roles`
 * is not a role of the schema. A `SchemaError` if two names of the schema are the same in Kotlin,
 * a name is reserved there, or an enum value or variant branch has no letters or digits to name
 * it by.
 */
declare function generate(schema: Schema, opts: GenerateOptions): Generated

declare namespace generate {
  /**
   * The name of the class that the generated source declares for `role`, or for a type, such as
   * `BlobsBlob` for the type `blobs/blob`. The handlers of a role are of the interface named
   * `<className>Handlers`.
   */
  function className(role: string): string

  export { type GenerateOptions, type Generated }
}

export = generate
