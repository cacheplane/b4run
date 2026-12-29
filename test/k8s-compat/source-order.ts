// The Docker smoke fixture can outlast every other parallel file when it
// starts near the end of the alphabetic project order. Queue it just after
// the CLI project, leaving the other files in Vitest's chosen order.
export function scheduleDockerSmoke<T extends { project: { name: string }; moduleId: string }>(
  ordered: T[],
): T[] {
  const smoke = ordered.findIndex(
    (file) =>
      file.project.name === "k8s-compat" &&
      file.moduleId.endsWith("/test/k8s-compat/assert-docker-smoke.test.ts"),
  )
  const cli = ordered.map((file) => file.project.name).lastIndexOf("@b4run/cli")
  if (cli === -1 || smoke <= cli + 1) return ordered

  const result = ordered.slice()
  const moved = result.splice(smoke, 1)
  result.splice(cli + 1, 0, ...moved)
  return result
}
