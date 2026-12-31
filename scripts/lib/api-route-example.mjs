/** Same sample application for the API generator and the source contract checks. */
export function routeExample(renderB4Types) {
  const generatedManifest = {
    appRoot: "/fixture/app",
    routes: [
      {
        id: "/hello/[tenant]",
        pathname: "/hello/[tenant]",
        kind: "workflow",
        entryFile: "/fixture/app/hello/[tenant].ts",
        routeDir: "/fixture/app/hello/[tenant]",
        segments: [
          { kind: "static", raw: "hello" },
          { kind: "dynamic", name: "tenant", raw: "[tenant]" },
        ],
      },
    ],
  }
  return renderB4Types(
    generatedManifest,
    [
      {
        pathname: "/hello/[tenant]",
        tools: [{ name: "greet", description: "Greet", inputType: "void", outputType: "string" }],
      },
    ],
    [{ pathname: "/hello/[tenant]", fields: [{ name: "status", type: '"ready"' }] }],
  )
}
