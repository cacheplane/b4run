import { execFile } from "node:child_process"
import { isAbsolute } from "node:path"

export const DEFAULT_GIT_TIMEOUT_MS = 15_000
export const DEFAULT_GIT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024
export const MAX_GIT_BATCH_FILES = 32

const MAX_GIT_TIMEOUT_MS = 300_000
const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024
const MAX_GIT_ROOT_BYTES = 4_096
const MAX_GIT_REF_BYTES = 1_024
const MAX_GIT_PATH_BYTES = 4_096

export class GitReadError extends Error {
  constructor(message, options) {
    super(message)
    this.name = "GitReadError"
    if (options?.cause !== undefined) {
      this.cause = options.cause
    }
    if (options?.exitCode !== undefined) {
      this.exitCode = options.exitCode
    }
    if (options?.code !== undefined) {
      this.code = options.code
    }
    if (options?.diagnostic !== undefined) {
      this.diagnostic = options.diagnostic
    }
  }
}

export class GitInputError extends GitReadError {
  constructor(message, code = "INVALID_INPUT") {
    super(message, { code })
    this.name = "GitInputError"
  }
}

export function createGitReader({
  root,
  run = runCommand,
  // Custom runners (including recovery) may not support writing to stdin.
  runBatch = run === runCommand ? runCommand : undefined,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_GIT_MAX_OUTPUT_BYTES,
}) {
  assertInputByteLength(root, MAX_GIT_ROOT_BYTES, "Git reader root")
  if (typeof root !== "string" || !isAbsolute(root) || hasControlCharacters(root)) {
    throw new GitInputError("Git reader root must be an absolute path")
  }
  if (typeof run !== "function" || (runBatch !== undefined && typeof runBatch !== "function")) {
    throw new GitInputError("Git runner must be a function")
  }
  assertBoundedInteger(timeoutMs, 1, MAX_GIT_TIMEOUT_MS, "Git timeout")
  assertBoundedInteger(maxOutputBytes, 1, MAX_GIT_OUTPUT_BYTES, "Git maximum output bytes")
  const options = {
    cwd: root,
    shell: false,
    timeout: timeoutMs,
    maxBuffer: maxOutputBytes,
    encoding: "utf8",
    windowsHide: true,
  }
  const read = (args) => executeGit(run, args, options, maxOutputBytes)
  function requestOptions(request) {
    const overrides = {}
    if (
      !request ||
      typeof request !== "object" ||
      Array.isArray(request) ||
      Object.keys(request).some((key) => !["signal", "timeoutMs"].includes(key))
    )
      throw new GitInputError("Invalid Git read options")
    if (request.timeoutMs !== undefined) {
      assertBoundedInteger(request.timeoutMs, 1, MAX_GIT_TIMEOUT_MS, "Git read timeout")
      overrides.timeout = Math.min(timeoutMs, request.timeoutMs)
    }
    if (request.signal !== undefined) {
      if (!(request.signal instanceof AbortSignal))
        throw new GitInputError("Invalid Git read abort signal")
      if (request.signal.aborted) throw gitFailure("ABORTED")
      overrides.signal = request.signal
    }
    return overrides
  }
  function showFiles({ ref, paths }, request = {}) {
    assertValidRef(ref)
    if (!/^[0-9a-f]{40}$/u.test(ref)) throw new GitInputError("Expected an exact Git commit")
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_GIT_BATCH_FILES) {
      throw new GitInputError("Invalid Git batch size")
    }
    const count = paths.length
    let input = ""
    for (const path of paths) {
      assertValidPath(path) // Rejects line breaks, so each path names exactly one object.
      input += `${ref}:${path}\n`
    }
    return executeGit(
      runBatch,
      ["cat-file", "--batch"],
      { ...options, ...requestOptions(request), encoding: "buffer", input },
      maxOutputBytes,
    ).then((output) => decodeBlobBatch(output, count))
  }
  return {
    ...(runBatch === undefined ? {} : { showFiles }),
    showFile({ ref, path }, request = {}) {
      assertValidRef(ref)
      assertValidPath(path)
      const overrides = requestOptions(request)
      return executeGit(
        run,
        ["show", `${ref}:${path}`],
        { ...options, ...overrides },
        maxOutputBytes,
      )
    },
    /** Read bounded binary repository contents without text decoding. */
    showFileBytes({ ref, path }, request = {}) {
      assertValidRef(ref)
      assertValidPath(path)
      return executeGit(
        run,
        ["show", `${ref}:${path}`],
        {
          ...options,
          ...requestOptions(request),
          encoding: "buffer",
        },
        maxOutputBytes,
      )
    },
    listTree({ ref }) {
      assertValidRef(ref)
      return read(["ls-tree", "-r", "--name-only", ref])
    },
    // Successful bounded ls-tree output is complete; -z preserves exact path boundaries.
    listTreeEntries({ ref }, request = {}) {
      assertValidRef(ref)
      return executeGit(
        run,
        ["ls-tree", "-r", "-z", "--full-tree", ref],
        { ...options, ...requestOptions(request) },
        maxOutputBytes,
      )
    },
    firstParent(ref) {
      assertValidRef(ref)
      return read(["rev-parse", "--verify", `${ref}^1`]).then((output) => exactCommit(output))
    },
    isAncestor({ ancestor, descendant }) {
      assertValidRef(ancestor)
      assertValidRef(descendant)
      return read(["merge-base", "--is-ancestor", ancestor, descendant]).then(
        () => true,
        (error) => {
          if (error instanceof GitReadError && error.exitCode === 1) {
            return false
          }
          throw error
        },
      )
    },
    listFirstParentHistory({ ref, maxCount = 1000 }) {
      assertValidRef(ref)
      if (!Number.isSafeInteger(maxCount) || maxCount <= 0 || maxCount > 10_000) {
        throw new GitInputError(`Invalid history limit: ${String(maxCount)}`)
      }
      return read(["rev-list", "--first-parent", `--max-count=${maxCount}`, ref]).then((output) =>
        output
          .split("\n")
          .filter((line) => line.length > 0)
          .map((line) => exactCommit(line)),
      )
    },
    resolveTag({ tag }) {
      assertValidTag(tag)
      return read(["rev-parse", "--verify", `refs/tags/${tag}^{commit}`]).then((output) =>
        exactCommit(output),
      )
    },
  }
}

function assertValidRef(ref) {
  assertInputByteLength(ref, MAX_GIT_REF_BYTES, "Git ref")
  if (
    typeof ref !== "string" ||
    hasControlCharacters(ref) ||
    !/^[A-Za-z0-9][A-Za-z0-9._+^/-]*$/u.test(ref) ||
    ref.includes("..") ||
    ref.includes("//") ||
    ref.endsWith("/") ||
    ref.endsWith(".") ||
    ref
      .split("/")
      .some((segment) => segment === "" || segment.startsWith(".") || segment.endsWith(".lock"))
  ) {
    throw new GitInputError("Invalid Git ref")
  }
}

function assertValidTag(tag) {
  assertInputByteLength(tag, MAX_GIT_REF_BYTES, "Git tag")
  try {
    assertValidRef(tag)
  } catch (error) {
    if (error?.code === "INPUT_TOO_LONG") {
      throw error
    }
    throw new GitInputError("Invalid Git tag")
  }
  if (tag.startsWith("refs/") || tag.includes("^")) {
    throw new GitInputError("Invalid Git tag")
  }
}

function assertValidPath(path) {
  assertInputByteLength(path, MAX_GIT_PATH_BYTES, "repository path")
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    hasControlCharacters(path) ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new GitInputError("Invalid repository path")
  }
}

function executeGit(run, args, options, maxOutputBytes) {
  return Promise.resolve()
    .then(() => run("git", args, options))
    .then(
      (output) => {
        if (options.encoding === "buffer") {
          if (!Buffer.isBuffer(output)) throw gitFailure("MALFORMED_OUTPUT")
          if (output.length > maxOutputBytes) throw gitFailure("OUTPUT_TOO_LARGE")
          return Buffer.from(output)
        }
        if (typeof output !== "string") {
          throw gitFailure("MALFORMED_OUTPUT")
        }
        if (Buffer.byteLength(output, "utf8") > maxOutputBytes) {
          throw gitFailure("OUTPUT_TOO_LARGE")
        }
        return output
      },
      (error) => {
        throw normalizeRunError(error, args)
      },
    )
}

function decodeGitText(bytes) {
  // Exact source hashing must not silently replace invalid UTF-8 or strip a BOM.
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw gitFailure("MALFORMED_OUTPUT")
  }
}

// cat-file --batch returns one record per input in order, including missing objects.
// Frame by byte count before decoding so newlines and multibyte text are unambiguous.
function decodeBlobBatch(output, count) {
  const files = []
  let cursor = 0
  for (let index = 0; index < count; index++) {
    const newline = output.indexOf(10, cursor)
    if (newline < 0 || newline - cursor > 64) throw gitFailure("MALFORMED_OUTPUT")
    const header = output.toString("latin1", cursor, newline)
    const match = /^[0-9a-f]{40} blob (0|[1-9][0-9]*)$/u.exec(header)
    if (!match) throw gitFailure("MALFORMED_OUTPUT")
    const start = newline + 1
    const end = start + Number(match[1])
    if (!Number.isSafeInteger(end) || output[end] !== 10) throw gitFailure("MALFORMED_OUTPUT")
    files.push(decodeGitText(output.subarray(start, end)))
    cursor = end + 1
  }
  if (cursor !== output.length) throw gitFailure("MALFORMED_OUTPUT")
  return files
}

function runCommand(command, args, { input, ...options }) {
  return new Promise((resolve, reject) => {
    const childOptions = { ...options, encoding: "buffer" }
    const child = execFile(command, args, childOptions, (error, stdout, stderr) => {
      if (error !== null) {
        if (Buffer.isBuffer(stderr)) {
          try {
            error.stderr = decodeGitText(stderr)
          } catch {
            error.stderr = null
          }
        }
        reject(error)
        return
      }
      try {
        if (options.encoding === "buffer") {
          resolve(stdout)
          return
        }
        resolve(decodeGitText(stdout))
      } catch (error) {
        reject(error)
      }
    })
    if (input !== undefined && child.stdin) {
      child.stdin.on("error", reject)
      child.stdin.end(input)
    }
  })
}

function normalizeRunError(error, args) {
  if (error instanceof GitReadError && error.code === "MALFORMED_OUTPUT")
    return gitFailure("MALFORMED_OUTPUT")
  const exitCode = Number.isInteger(error?.exitCode)
    ? error.exitCode
    : Number.isInteger(error?.code)
      ? error.code
      : undefined
  let code = "SPAWN_ERROR"
  if (error?.code === "ABORT_ERR") {
    code = "ABORTED"
  } else if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    code = "OUTPUT_TOO_LARGE"
  } else if (
    error?.code === "ETIMEDOUT" ||
    (error?.killed === true && error?.signal !== undefined)
  ) {
    code = "TIMEOUT"
  } else if (exitCode !== undefined) {
    code = isExactMissingHistoryRef(error, args, exitCode) ? "REF_NOT_FOUND" : "EXIT_NONZERO"
  }
  return gitFailure(code, { exitCode, diagnostic: redactStderr(error?.stderr) })
}

function isExactMissingHistoryRef(error, args, exitCode) {
  return (
    exitCode === 128 &&
    args[0] === "rev-list" &&
    typeof error?.stderr === "string" &&
    /^fatal: (?:bad revision|ambiguous argument) /u.test(error.stderr)
  )
}

function gitFailure(code, { exitCode, diagnostic } = {}) {
  return new GitReadError(`Git read failed (${code})`, {
    code,
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(diagnostic === null || diagnostic === undefined ? {} : { diagnostic }),
  })
}

function redactStderr(value) {
  return typeof value === "string" && value.length > 0 ? "Git stderr was redacted" : null
}

function exactCommit(output) {
  const value = output.trim()
  if (!/^[0-9a-f]{40}$/u.test(value)) {
    throw gitFailure("MALFORMED_OUTPUT")
  }
  return value
}

function assertBoundedInteger(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new GitInputError(`Invalid ${label}: ${String(value)}`)
  }
}

function hasControlCharacters(value) {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint <= 31 || codePoint === 127
  })
}

function assertInputByteLength(value, maximum, label) {
  if (typeof value === "string" && Buffer.byteLength(value, "utf8") > maximum) {
    throw new GitInputError(`${label} exceeds byte limit`, "INPUT_TOO_LONG")
  }
}
